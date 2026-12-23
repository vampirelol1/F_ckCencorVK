// Find audio items inside a response body and let a callback patch them.
//
// Handles, in this order:
//  1. JSON bodies (optionally wrapped like `<!--{...}` or `<!json>{...}`), only when the caller says the URL is an audio endpoint;
//  2. HTML (or HTML inside JSON strings) containing `data-audio="[...]"` attributes.
//
// The input string is returned untouched (same reference) unless something actually changed,
// so unrelated responses cost one parse at most and never get re-serialised.

import { DEFAULT_INDEX, isAudioItem, isAudioObject } from './audio-item.js'
import { decodeEntities, encodeAttr } from './text.js'

export const MAX_TEXT = 8 * 1024 * 1024
const ATTR_RE = /data-audio=(?:"([^"]*)"|'([^']*)')/g
const MAX_DEPTH = 14

/** Rewrite `data-audio` attributes in an HTML string. `onItem(array) -> changed`. */
export function transformHtml(html, onItem, ix = DEFAULT_INDEX) {
    if (html.indexOf('data-audio=') === -1) return html
    let changed = false
    const out = html.replace(ATTR_RE, (whole, dq, sq) => {
        const quote = dq !== undefined ? '"' : "'"
        let arr
        try {
            arr = JSON.parse(decodeEntities(dq !== undefined ? dq : sq))
        } catch {
            return whole
        }
        if (!isAudioItem(arr, ix) || !onItem(arr)) return whole
        changed = true
        return `data-audio=${quote}${encodeAttr(JSON.stringify(arr), quote)}${quote}`
    })
    return changed ? out : html
}

/**
 * Walk a parsed value in place. Returns true if any callback reported a change.
 * @param {{ix?:object, onItem:(a:any[])=>boolean, onObject?:(o:object)=>boolean, onHtml?:(s:string)=>string}} h
 */
export function walk(root, h) {
    const ix = h.ix || DEFAULT_INDEX
    let changed = false
    const visitString = (container, key, str) => {
        if (h.onHtml && str.length > 20 && str.indexOf('data-audio=') !== -1) {
            const next = h.onHtml(str)
            if (next !== str) {
                container[key] = next
                changed = true
            }
        }
    }
    const visit = (node, depth) => {
        if (node === null || typeof node !== 'object' || depth > MAX_DEPTH) return
        if (Array.isArray(node)) {
            if (isAudioItem(node, ix)) {
                if (h.onItem(node)) changed = true
                return
            }
            for (let i = 0; i < node.length; i++) {
                const v = node[i]
                if (typeof v === 'string') visitString(node, i, v)
                else if (v !== null && typeof v === 'object') visit(v, depth + 1)
            }
            return
        }
        if (h.onObject && isAudioObject(node)) {
            if (h.onObject(node)) changed = true
            return
        }
        if (h.onMasked && typeof node.title === 'string' && (node.title.indexOf('*') !== -1 || Array.isArray(node.main_artists)) && h.onMasked(node)) changed = true
        for (const k of Object.keys(node)) {
            const v = node[k]
            if (typeof v === 'string') visitString(node, k, v)
            else if (v !== null && typeof v === 'object') visit(v, depth + 1)
        }
    }
    visit(root, 0)
    return changed
}

function locateJson(text) {
    let start = -1
    const marker = text.indexOf('<!json>')
    if (marker !== -1 && marker < 4096) start = marker + 7
    if (start === -1) {
        const limit = Math.min(text.length, 64)
        for (let i = 0; i < limit; i++) {
            const c = text.charCodeAt(i)
            if (c === 123 || c === 91) {
                start = i
                break
            }
        }
    }
    if (start === -1) return null
    const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']')) + 1
    return end > start ? { start, end } : null
}

/**
 * @param {string} text response body
 * @param {{ix?:object, jsonAllowed:boolean, onItem:Function, onObject?:Function, onRoot?:(v:any)=>boolean, onParsed?:(v:any)=>void, onUnparsed?:(note:string)=>void}} h
 * @returns {string} the same string when nothing changed
 */
export function transformText(text, h) {
    if (typeof text !== 'string' || text.length < 8 || text.length > MAX_TEXT) return text
    const ix = h.ix || DEFAULT_INDEX
    const onHtml = s => transformHtml(s, h.onItem, ix)
    const hasAttr = text.indexOf('data-audio=') !== -1

    if (h.jsonAllowed) {
        const span = locateJson(text)
        if (span) {
            let value
            try {
                value = JSON.parse(text.slice(span.start, span.end))
            } catch {
                h.onUnparsed?.('json-parse-failed')
            }
            if (value !== undefined) {
                h.onParsed?.(value)
                const walked = walk(value, { ix, onItem: h.onItem, onObject: h.onObject, onMasked: h.onMasked, onHtml })
                const rooted = h.onRoot ? h.onRoot(value) : false // whole-answer changes, such as added tracks
                if (walked || rooted) {
                    return text.slice(0, span.start) + JSON.stringify(value) + text.slice(span.end)
                }
                return text
            }
        }
    }
    return hasAttr ? transformHtml(text, h.onItem, ix) : text
}

/** Types-only outline of a value, for diagnostics. Never includes content. */
export function shape(value, depth = 0) {
    if (value === null) return 'null'
    if (Array.isArray(value)) {
        if (depth >= 4) return `array(${value.length})`
        return `[${value.slice(0, 6).map(v => shape(v, depth + 1)).join(', ')}${value.length > 6 ? ', …' : ''}]#${value.length}`
    }
    if (typeof value === 'object') {
        if (depth >= 4) return 'object'
        const keys = Object.keys(value)
        return `{${keys.slice(0, 10).map(k => `${k}: ${shape(value[k], depth + 1)}`).join(', ')}${keys.length > 10 ? ', …' : ''}}`
    }
    if (typeof value === 'string') return `string(${value.length})`
    return typeof value
}
