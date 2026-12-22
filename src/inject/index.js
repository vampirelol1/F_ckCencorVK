// Entry point of the page-side script (world: MAIN, run_at: document_start).
// Holds a replica of the merged override table and applies it synchronously to responses.

import { DEFAULT_INDEX, currentTrackFromTuple } from '../core/audio-item.js'
import { createEngine } from '../core/engine.js'
import { createNameIndex } from '../core/names.js'
import { EVT_TO_EXT, EVT_TO_PAGE, emit, listen } from '../core/protocol.js'
import { installPlayerCoverFix } from './cover-fix.js'
import { installHooks } from './hooks.js'
import { createLyrics } from './lyrics.js'
import { createProbe } from './probe.js'

const state = {
    enabled: true,
    debug: true, // collecting the data of the report is always on (it is cheap and capped); console messages need `verbose`
    verbose: false,
    ix: DEFAULT_INDEX,
    jsonRe: /audio|music|al_|catalog|playlist|mix|batch\.call/i,
    patches: new Map(),
    names: null, // name index for lists keyed by Yandex ids
    insert: false, // add tracks the list knows but VK does not show to artist lists
    mark: true, // a sign after the title of replaced tracks
    synth: new Map(), // the added tracks by key
    lyrics: null, // which track a lyrics request is about, and the lines of the list for it
}

const probe = createProbe({ state })

// ---- lyrics: the service worker fetches the files of the list, the page only asks (and only for addresses the list itself named) ----
const lyricWaiters = new Map()
let lyricSeq = 0

function loadLyrics(query) {
    return new Promise(resolve => {
        const id = ++lyricSeq
        const timer = setTimeout(() => {
            lyricWaiters.delete(id)
            resolve({ lines: null, source: '', trace: 'page-timeout' })
        }, 6000)
        lyricWaiters.set(id, answer => {
            clearTimeout(timer)
            resolve(answer)
        })
        const q = typeof query === 'string' ? { url: query } : query && typeof query === 'object' ? query : {}
        emit(document, EVT_TO_EXT, {
            t: 'lyrics',
            id,
            url: typeof q.url === 'string' ? q.url : '',
            title: typeof q.title === 'string' ? q.title : '',
            artist: typeof q.artist === 'string' ? q.artist : '',
            duration: Number(q.duration) || 0,
        })
    })
}

state.lyrics = createLyrics({ state, load: loadLyrics })

// ---- report which tracks the page has seen (powers the "recent tracks" list in the editor) ----
const pending = new Map()
const sent = new Set()
let timer = 0

function flushSeen() {
    timer = 0
    if (!pending.size) return
    const items = [...pending.values()].slice(0, 500)
    pending.clear()
    for (const [key] of items) sent.add(key)
    if (sent.size > 5000) sent.clear()
    emit(document, EVT_TO_EXT, { t: 'seen', items })
}

function onSeen(key, title, artist) {
    if (sent.has(key) || pending.has(key)) return
    pending.set(key, [key, String(title).slice(0, 200), String(artist).slice(0, 200)])
    if (!timer) timer = setTimeout(flushSeen, 500)
}

const engine = createEngine(state, { onSeen, log: (...args) => console.log('[FckCensor VK]', ...args), onNameMiss: (...args) => probe.nameMiss(...args), onPatched: (...args) => probe.patched(...args), onObjectSeen: (o, matched) => probe.object(o, matched), onInserted: n => probe.inserted(n), onMaskedAlbum: (title, artist, count, ok) => probe.maskedTitle('альбом/плейлист', title, artist, 0, ok), onInsertNote: (url, text, kind) => probe.insertNote(url, text, kind), onArrayItem: (item, ix, matched) => probe.arrayItem(item, ix, matched), onTrack: (...args) => state.lyrics.note(...args), onLyrics: note => probe.lyrics(note), onAnswer: (method, params, done) => probe.answered(method, params, done), onCover: url => probe.cover(url) })

installHooks({ state, engine, probe })
installPlayerCoverFix({ state })

function regexFrom(pattern) {
    try {
        return new RegExp(pattern, 'i')
    } catch {
        return /audio|music|al_|catalog|playlist|mix|batch\.call/i
    }
}

// Rows rendered by the server on a hard page load never pass through XHR/fetch, so fix their data attributes once the DOM exists.
function patchServerRenderedRows() {
    if (document.readyState === 'loading') return
    try {
        const n = engine.attributes(document)
        if (state.verbose && n) console.log(`[FckCensor VK] patched ${n} server-rendered rows`)
    } catch (error) {
        if (state.verbose) console.warn('[FckCensor VK] row patch failed', error)
    }
}
document.addEventListener('DOMContentLoaded', patchServerRenderedRows)

listen(document, EVT_TO_PAGE, message => {
    if (message.t === 'init') {
        const cfg = message.cfg || {}
        state.enabled = cfg.enabled !== false
        state.debug = cfg.debug !== false
        state.verbose = cfg.verbose === true
        state.insert = cfg.insert !== false
        state.mark = cfg.mark !== false
        if (state.debug) probe.watchMedia()
        state.ix = { ...DEFAULT_INDEX, ...(cfg.ix || {}) }
        state.jsonRe = regexFrom(cfg.jsonPattern)
        state.patches = new Map(Array.isArray(message.entries) ? message.entries : [])
        state.names = Array.isArray(message.names) && message.names.length ? createNameIndex(message.names) : null
        if (state.verbose) console.log(`[FckCensor VK] init: ${state.patches.size} overrides, ${state.names ? state.names.size : 0} names, enabled=${state.enabled}`)
        patchServerRenderedRows()
    } else if (message.t === 'report-request') {
        // answer with the diagnostics snapshot (no titles, no ids, no query strings; see probe.js)
        emit(document, EVT_TO_EXT, { t: 'report', id: message.id, data: { ...probe.snapshot(), engine: engine.stats } })
    } else if (message.t === 'current-track-request') {
        let track = null
        try {
            track = currentTrackFromTuple(window.getAudioPlayer?.()?.getCurrentAudio?.())
        } catch {
            track = null
        }
        emit(document, EVT_TO_EXT, { t: 'current-track', id: message.id, track })
    } else if (message.t === 'lyrics') {
        const waiter = lyricWaiters.get(message.id)
        if (waiter) {
            lyricWaiters.delete(message.id)
            const lines = Array.isArray(message.lines) ? message.lines.filter(l => typeof l === 'string').slice(0, 600) : null
            const timestamps = Array.isArray(message.timestamps)
                ? message.timestamps
                      .filter(t => t && Number.isFinite(Number(t.begin)) && Number.isFinite(Number(t.end)) && typeof t.line === 'string')
                      .slice(0, 600)
                      .map(t => ({ begin: Math.max(0, Math.round(Number(t.begin))), end: Math.max(0, Math.round(Number(t.end))), line: t.line.slice(0, 400) }))
                : []
            const source = typeof message.source === 'string' ? message.source : ''
            const trace = typeof message.trace === 'string' ? message.trace : ''
            waiter({ lines, timestamps, source, trace })
        }
    } else if (message.t === 'delta') {
        for (const [key, patch] of message.set || []) state.patches.set(key, patch)
        for (const key of message.del || []) state.patches.delete(key)
    }
})

// The content script may start before or after this script; whichever comes second triggers a (re)send.
emit(document, EVT_TO_EXT, { t: 'hello' })
