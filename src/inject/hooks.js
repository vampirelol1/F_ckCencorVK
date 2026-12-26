// XHR / fetch interception. Runs in the page's own JS world at document_start.
//
// Design rules:
//  * only same-origin and vk.ru / vk.com requests are considered, and only those whose URL matches
//    state.jsonRe are read at all (fetch bodies are never touched for other URLs);
//  * any error falls back to the untouched original value, the page must never break because of us;
//  * results are cached per XHR instance, so repeated `responseText` reads cost nothing.

import { bodyToString, mentionsSynthetic, requestParams } from '../core/insert.js'
import { batchRequests, flatParams } from '../core/synthetic.js'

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
export function installHooks({ win = window, state, engine, probe = null, covers = null }) {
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
    const syncRequests = new WeakSet() // synchronous XHR cannot be held back
    // reading foreign answers for the report is always on, so it is capped: a long session must not pay for it
    let sniffBudget = 150
    let bodyBudget = 400
    const LYRICS_CALL = /audio\.getLyrics/
    // The list's lines for the lyrics a request asks for are fetched first (null when there is nothing to wait for)
    const lyricsHold = (href, body) => {
        try {
            if (!state.enabled || !state.lyrics) return null
            const text = bodyToString(body)
            if (LYRICS_CALL.test(href)) return state.lyrics.prefetch(requestParams(href, text))
            if (/batch\.call/.test(href) && text.includes('audio.getLyrics')) {
                const reqs = batchRequests(text)
                if (!reqs) return null
                const waits = []
                for (const one of reqs) {
                    if (one.method !== 'audio.getLyrics') continue
                    const p = state.lyrics.prefetch(flatParams(one))
                    if (p) waits.push(p)
                }
                return waits.length ? Promise.all(waits) : null
            }
            return null
        } catch {
            return null
        }
    }
    const bodies = new WeakMap() // xhr -> request body (strings and URLSearchParams only), needed for the parameters of a few methods
    const requestOf = (href, body) => {
        let params
        return {
            body,
            get params() {
                return (params ??= requestParams(href, body))
            },
        }
    }
    const noteSynthetic = (href, body) => {
        if (probe && state.synth && state.synth.size && (mentionsSynthetic(body) || mentionsSynthetic(href))) probe.fake(href, body)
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
                const bodyStr = bodyToString(body)
                if (bodyStr) bodies.set(this, bodyStr)
                noteSynthetic(href, bodyStr)
                if (state.debug && probe && bodyBudget > 0) {
                    bodyBudget--
                    probe.body(href, bodyStr)
                }
                const hold = syncRequests.has(this) ? null : lyricsHold(href, bodyStr)
                if (hold) {
                    // the request leaves as soon as the lines are here (or after a few seconds): the answer is completed when it arrives
                    const self = this
                    const args = arguments
                    hold.then(() => {
                        try {
                            originalSend.apply(self, args)
                        } catch {
                            /* aborted in the meantime */
                        }
                    })
                    return undefined
                }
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
        if (rest[0] === false) syncRequests.add(this)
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
                    if (state.debug && probe && !sniffed.has(this) && sniffBudget > 0) {
                        sniffed.add(this)
                        sniffBudget--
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
                        const withCovers = out !== value && covers ? covers.rewriteTextSync(out) : out
                        cache.set(this, { raw: value, out: withCovers })
                        return withCovers
                    }
                    if (prop === 'response' && this.responseType === 'json' && typeof value === 'object' && !jsonDone.has(value)) {
                        jsonDone.add(value)
                        engine.json(value, href, requestOf(href, bodies.get(this)))
                    }
                } catch (error) {
                    if (state.verbose) console.warn('[FckCensor VK] XHR transform failed', error)
                }
                return value
            },
        })
    }

    if (typeof originalFetch === 'function') {
        win.fetch = function (input, init) {
            let href = null
            try {
                href = absolute(typeof input === 'string' || input instanceof win.URL ? input : input && input.url, win, foreign)
            } catch {
                href = null
            }
            const bodyStr = href ? bodyToString(init && init.body) : ''
            const hold = href ? lyricsHold(href, bodyStr) : null
            const self = this
            const args = arguments
            const promise = hold ? hold.then(() => originalFetch.apply(self, args)) : originalFetch.apply(this, arguments)
            if (href) probe?.seen(href, wanted(href))
            if (href) {
                try {
                    noteSynthetic(href, bodyStr)
                } catch {
                    /* ignore */
                }
            }
            if (href && state.debug && probe && bodyBudget > 0) {
                try {
                    bodyBudget--
                    probe.body(href, bodyStr)
                } catch {
                    /* diagnostics must never break the request */
                }
            }
            if (href && !wanted(href) && state.debug && probe && sniffBudget > 0) {
                sniffBudget--
                promise.then(r => r.clone().text()).then(t => probe.sniff(href, t)).catch(() => {})
            }
            if (!href || !wanted(href)) return promise
            return promise.then(async response => {
                try {
                    const type = response.headers.get('content-type') || ''
                    if (type && !/json|text|javascript|html/i.test(type)) return response
                    const text = await response.clone().text()
                    const out = run(href, text, requestOf(href, bodyStr))
                    if (out === text) return response
                    const withCovers = covers ? await covers.rewriteTextAsync(out) : out
                    const headers = new Headers(response.headers)
                    headers.delete('content-length')
                    headers.delete('content-encoding')
                    const copy = new Response(withCovers, {
                        status: response.status >= 400 ? 200 : response.status,
                        statusText: response.status >= 400 ? 'OK' : response.statusText,
                        headers,
                    })
                    try {
                        Object.defineProperty(copy, 'url', { value: response.url })
                    } catch {
                        /* url stays empty, harmless */
                    }
                    return copy
                } catch (error) {
                    if (state.verbose) console.warn('[FckCensor VK] fetch transform failed', error)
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
