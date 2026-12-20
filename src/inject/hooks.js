// XHR / fetch interception. Runs in the page's own JS world at document_start.
//
// Design rules:
//  * only same-origin and vk.ru / vk.com requests are considered, and only those whose URL matches
//    state.jsonRe are read at all (fetch bodies are never touched for other URLs);
//  * any error falls back to the untouched original value, the page must never break because of us;
//  * results are cached per XHR instance, so repeated `responseText` reads cost nothing.

import { mentionsSynthetic, requestParams } from '../core/insert.js'

const VK_HOST = /(?:^|\.)vk\.(?:ru|com)$/i

function absolute(url, win, onForeign) {
    try {
        const u = new URL(String(url), win.location.href)
        if (u.origin === win.location.origin || VK_HOST.test(u.hostname)) return u.href
        onForeign?.(u.hostname, u.href)
        return null
    } catch {
        return null
    }
}

/**
 * @param {{win?:Window, state:{enabled:boolean, jsonRe:RegExp}, engine:{text:Function, json:Function}}} deps
 * @returns {() => void} uninstall function (used by tests)
 */
export function installHooks({ win = window, state, engine, probe = null }) {
    const XHR = win.XMLHttpRequest.prototype
    const originalOpen = XHR.open
    const originalFetch = win.fetch
    const getters = {}
    const urls = new WeakMap() // xhr -> absolute url (only for in-scope requests)
    const cache = new WeakMap() // xhr -> { raw, out }
    const jsonDone = new WeakSet()

    // Reading the body is only worth it when the request can contain audio items.
    const wanted = href => state.jsonRe.test(href) || href.includes('/audio') || href.includes('music')
    const foreign = probe ? (host, href) => probe.foreign(host, href) : undefined
    const sniffed = new WeakSet()
    const bodies = new WeakMap() // xhr -> request body (strings and URLSearchParams only), needed for the parameters of a few methods
    const requestOf = (href, body) => {
        let params
        return {
            get params() {
                return (params ??= requestParams(href, body))
            },
        }
    }
    const noteSynthetic = (href, body) => {
        if (probe && state.synth && state.synth.size && (mentionsSynthetic(body) || mentionsSynthetic(href))) probe.fake(href)
    }
    const run = (href, text, request) => {
        const before = engine.stats
        const out = engine.text(text, href, request)
        const after = engine.stats
        probe?.result(href, after.found - before.found, after.patched - before.patched, text.length)
        if (probe) probe.shape(href, text) // first answer of each endpoint only: the report shows how pages are built
        if (state.debug && probe && after.found === before.found) probe.sniff(href, text) // read, but no track recognised: what is in there?
        return out
    }

    const originalSend = XHR.send
    XHR.send = function (body) {
        try {
            const href = urls.get(this)
            if (href) {
                if (typeof body === 'string' || (body && Object.prototype.toString.call(body) === '[object URLSearchParams]')) bodies.set(this, body)
                noteSynthetic(href, typeof body === 'string' ? body : '')
                if (state.debug && probe) probe.body(href, body)
            }
        } catch {
            /* diagnostics must never break the request */
        }
        return originalSend.apply(this, arguments)
    }

    XHR.open = function (method, url, ...rest) {
        const href = absolute(url, win, foreign)
        if (href) probe?.seen(href, wanted(href))
        if (href) urls.set(this, href)
        else urls.delete(this)
        return originalOpen.call(this, method, url, ...rest)
    }

    for (const prop of ['responseText', 'response']) {
        const descriptor = Object.getOwnPropertyDescriptor(XHR, prop)
        if (!descriptor || !descriptor.get) continue
        getters[prop] = descriptor
        Object.defineProperty(XHR, prop, {
            configurable: true,
            enumerable: descriptor.enumerable,
            get() {
                const value = descriptor.get.call(this) // may throw exactly like the native getter
                if (this.readyState !== 4 || value == null) return value
                const href = urls.get(this)
                if (!href) return value
                if (!wanted(href)) {
                    if (state.debug && probe && !sniffed.has(this)) {
                        sniffed.add(this)
                        try {
                            probe.sniff(href, value)
                        } catch {
                            /* diagnostics must never break the page */
                        }
                    }
                    return value
                }
                try {
                    if (typeof value === 'string') {
                        const hit = cache.get(this)
                        if (hit && hit.raw === value) return hit.out
                        const out = run(href, value, requestOf(href, bodies.get(this)))
                        cache.set(this, { raw: value, out })
                        return out
                    }
                    if (prop === 'response' && this.responseType === 'json' && typeof value === 'object' && !jsonDone.has(value)) {
                        jsonDone.add(value)
                        engine.json(value, href, requestOf(href, bodies.get(this)))
                    }
                } catch (error) {
                    if (state.debug) console.warn('[FckCensor VK] XHR transform failed', error)
                }
                return value
            },
        })
    }

    if (typeof originalFetch === 'function') {
        win.fetch = function (input, init) {
            const promise = originalFetch.apply(this, arguments)
            let href = null
            try {
                href = absolute(typeof input === 'string' || input instanceof win.URL ? input : input && input.url, win, foreign)
            } catch {
                href = null
            }
            if (href) probe?.seen(href, wanted(href))
            if (href) {
                try {
                    noteSynthetic(href, init && typeof init.body === 'string' ? init.body : '')
                } catch {
                    /* ignore */
                }
            }
            if (href && state.debug && probe) {
                try {
                    probe.body(href, init && init.body)
                } catch {
                    /* diagnostics must never break the request */
                }
            }
            if (href && !wanted(href) && state.debug && probe) {
                promise.then(r => r.clone().text()).then(t => probe.sniff(href, t)).catch(() => {})
            }
            if (!href || !wanted(href)) return promise
            return promise.then(async response => {
                try {
                    const type = response.headers.get('content-type') || ''
                    if (type && !/json|text|javascript|html/i.test(type)) return response
                    const text = await response.clone().text()
                    const out = run(href, text, requestOf(href, init && init.body))
                    if (out === text) return response
                    const headers = new Headers(response.headers)
                    headers.delete('content-length')
                    headers.delete('content-encoding')
                    const copy = new Response(out, { status: response.status, statusText: response.statusText, headers })
                    try {
                        Object.defineProperty(copy, 'url', { value: response.url })
                    } catch {
                        /* url stays empty, harmless */
                    }
                    return copy
                } catch (error) {
                    if (state.debug) console.warn('[FckCensor VK] fetch transform failed', error)
                    return response
                }
            })
        }
    }

    return () => {
        XHR.open = originalOpen
        XHR.send = originalSend
        for (const [prop, descriptor] of Object.entries(getters)) Object.defineProperty(XHR, prop, descriptor)
        if (typeof originalFetch === 'function') win.fetch = originalFetch
    }
}
