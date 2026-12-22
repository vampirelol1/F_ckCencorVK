// Page side of the lyrics feature: which track is a lyrics request about, and are the list's lines for it at hand?
//
// The answer of `audio.getLyrics` is changed synchronously (XHR getter), so the lines must already be here when it arrives.
// They are fetched by the service worker (the page may not talk to GitHub) and asked for BEFORE the request leaves: the request
// is held back for a moment (see hooks.js) until the lines are here, or a few seconds have passed.

import { lyricCandidates } from '../core/lyrics.js'
import { unmarked } from '../core/mark.js'

const KNOWN_LIMIT = 4000
const HOLD_MS = 6000

/**
 * @param {{state:{names:{lyricsFor:Function}|null, synth?:Map}, load:(query:{url:string,title:string,artist:string,duration:number})=>Promise<{lines:string[]|null,source?:string,trace?:string}|string[]|null>}} deps
 */
export function createLyrics({ state, load }) {
    const known = new Map() // key -> [title, artist, duration] of the tracks as VK sent them (before any change)
    const byTrackId = new Map() // track_id -> key
    const cache = new Map() // cacheKey -> string[] (lines)
    const metaCache = new Map() // cacheKey -> { source, trace, timestamps }
    const lastTrace = new Map() // cacheKey -> string
    const pending = new Map() // cacheKey -> Promise

    const warm = (cacheKey, query) => {
        if (cache.has(cacheKey)) return Promise.resolve(cache.get(cacheKey))
        let p = pending.get(cacheKey)
        if (!p) {
            p = Promise.race([load(query), new Promise(resolve => setTimeout(() => resolve({ lines: null, timestamps: [], source: '', trace: 'page-timeout' }), HOLD_MS))])
                .then(res => {
                    pending.delete(cacheKey)
                    const lines = Array.isArray(res) ? res : res && Array.isArray(res.lines) ? res.lines : []
                    const timestamps = !Array.isArray(res) && res && Array.isArray(res.timestamps) ? res.timestamps : []
                    const source = !Array.isArray(res) && res && typeof res.source === 'string' ? res.source : ''
                    const trace = !Array.isArray(res) && res && typeof res.trace === 'string' ? res.trace : ''
                    if (trace) lastTrace.set(cacheKey, trace)
                    const ok = lines.length ? lines : []
                    if (ok.length) {
                        cache.set(cacheKey, ok) // a failure is not remembered: the next request tries again
                        metaCache.set(cacheKey, { source, trace, timestamps })
                    }
                    return ok
                })
                .catch(() => {
                    pending.delete(cacheKey)
                    lastTrace.set(cacheKey, 'page-err')
                    return []
                })
            pending.set(cacheKey, p)
        }
        return p
    }

    return {
        /** A track went by in a response of VK: remember what VK called it. */
        note(key, title, artist, duration, trackId) {
            if (typeof key !== 'string') return
            const cleanTitle = unmarked(title)
            known.delete(key)
            known.set(key, [cleanTitle, artist, duration])
            if (trackId !== undefined && trackId !== null) byTrackId.set(String(trackId), key)
            if (known.size > KNOWN_LIMIT) {
                known.delete(known.keys().next().value)
                if (byTrackId.size > KNOWN_LIMIT * 2) byTrackId.clear()
            }
        },
        /** The request's parameters -> { key, url, title, artist, duration, known, cacheKey }. */
        find(params) {
            const { keys, numbers } = lyricCandidates(params)
            let key = keys.find(k => known.has(k))
            if (!key) for (const n of numbers) if (byTrackId.has(n)) key = byTrackId.get(n)
            let meta = key ? known.get(key) : null
            if (!meta && state.synth && state.synth.size) {
                const sKey = keys.find(k => state.synth.has(k))
                if (sKey) {
                    const tr = state.synth.get(sKey)
                    key = sKey
                    meta = [unmarked(tr.title), tr.artist, Number(tr.duration) || 0]
                }
            }
            if (!meta) return { key: '', url: '', title: '', artist: '', duration: 0, known: false, cacheKey: '' }
            const [title, artist, duration] = meta
            const names = state.names
            const url = names && typeof names.lyricsFor === 'function' ? names.lyricsFor(title, artist, duration) || '' : ''
            const cacheKey = url || (title && artist ? `lrclib:${artist}\u0000${title}` : '')
            return { key, url, title, artist, duration: Number(duration) || 0, known: true, cacheKey }
        },
        /** Lines that are already here for this request, or undefined. */
        linesFor(params) {
            const hit = this.find(params)
            return hit.cacheKey && cache.has(hit.cacheKey) ? cache.get(hit.cacheKey) : undefined
        },
        /** Source/trace metadata for the last lookup of this request's track. */
        metaFor(params) {
            const hit = this.find(params)
            if (!hit.cacheKey) return null
            if (metaCache.has(hit.cacheKey)) return metaCache.get(hit.cacheKey)
            return lastTrace.has(hit.cacheKey) ? { source: '', trace: lastTrace.get(hit.cacheKey), timestamps: [] } : null
        },
        /** A promise for the lines of the request's track when they still have to be fetched, else null (nothing to wait for). */
        prefetch(params) {
            const hit = this.find(params)
            if (!hit.cacheKey || cache.has(hit.cacheKey)) return null
            if (!hit.url && (!hit.title || !hit.artist)) return null
            return warm(hit.cacheKey, { url: hit.url, title: hit.title, artist: hit.artist, duration: hit.duration })
        },
        get size() {
            return known.size
        },
    }
}
