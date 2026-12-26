// Entry point of the page-side script (world: MAIN, run_at: document_start).
// Holds a replica of the merged override table and applies it synchronously to responses.

import { DEFAULT_INDEX, currentTrackFromTuple } from '../core/audio-item.js'
import { extractProxyCoverUrls, isProxyCoverUrl } from '../core/covers.js'
import { createEngine } from '../core/engine.js'
import { SAVED_LS_KEY, normalizeSavedStore, reconcileSavedStores } from '../core/library.js'
import { createNameIndex } from '../core/names.js'
import { EVT_TO_EXT, EVT_TO_PAGE, emit, listen } from '../core/protocol.js'
import { installCspCoverFix, installPlayerCoverFix } from './cover-fix.js'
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
    saved: { v: 1, updatedAt: 0, tracks: [] }, // saved deleted tracks for «Моя музыка»
    lyrics: null, // which track a lyrics request is about, and the lines of the list for it
}

function hydrateSaved(raw) {
    state.saved = reconcileSavedStores(raw, state.saved).data
    const owner = state.saved.userId || window.vk?.id || -1999999999
    for (const rec of state.saved.tracks) {
        state.lyrics.note(`${owner}_${rec.id}`, rec.title, rec.artist, rec.duration, rec.id)
    }
}

const probe = createProbe({ state })
let pageInited = false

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

try {
    const raw = window.localStorage.getItem(SAVED_LS_KEY)
    if (raw) hydrateSaved(JSON.parse(raw))
} catch {
    /* localStorage may be blocked or invalid; content.js will push saved tracks on init */
}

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

// ---- cover proxy: fetch external covers (blocked by VK's img-src CSP) through the service worker ----
const COVER_CACHE_LIMIT = 400
const COVER_URL_CAP = 25
const COVER_TIMEOUT_MS = 2500

function dataUrlToBlob(dataUrl) {
    try {
        const comma = dataUrl.indexOf(',')
        if (comma === -1) return null
        const header = dataUrl.slice(0, comma)
        const mimeMatch = /^data:([^;,]+)/i.exec(header)
        const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg'
        if (!mime.startsWith('image/')) return null
        const bin = atob(dataUrl.slice(comma + 1))
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        return new Blob([bytes], { type: mime })
    } catch {
        return null
    }
}

function createCoverLoader() {
    const resolved = new Map() // origUrl -> blob: or data: URL
    const inflight = new Map() // origUrl -> Promise<string>
    const waiters = new Map() // seq -> fn(dataUrl)
    let seq = 0
    let blobOk = null // null until tested once on first image

    const testBlob = url =>
        new Promise(resolve => {
            let done = false
            const finish = ok => {
                if (done) return
                done = true
                clearTimeout(timer)
                resolve(ok)
            }
            const timer = setTimeout(() => finish(false), 300)
            try {
                const img = new Image()
                img.onload = () => finish(true)
                img.onerror = () => finish(false)
                img.src = url
            } catch {
                finish(false)
            }
        })

    const remember = (orig, usable) => {
        if (!usable) return ''
        resolved.delete(orig)
        resolved.set(orig, usable)
        while (resolved.size > COVER_CACHE_LIMIT) {
            const [oldKey, oldVal] = resolved.entries().next().value
            resolved.delete(oldKey)
            if (typeof oldVal === 'string' && oldVal.startsWith('blob:')) {
                try {
                    URL.revokeObjectURL(oldVal)
                } catch {
                    /* ignore */
                }
            }
        }
        return usable
    }

    const requestDataUrl = url =>
        new Promise(resolve => {
            const id = ++seq
            const timer = setTimeout(() => {
                waiters.delete(id)
                resolve('')
            }, COVER_TIMEOUT_MS)
            waiters.set(id, dataUrl => {
                clearTimeout(timer)
                resolve(typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') ? dataUrl : '')
            })
            emit(document, EVT_TO_EXT, { t: 'cover', id, url })
        })

    const toUsableUrl = async dataUrl => {
        if (!dataUrl) return ''
        if (blobOk === false) return dataUrl
        const blob = dataUrlToBlob(dataUrl)
        if (!blob) return dataUrl
        let blobUrl = ''
        try {
            blobUrl = URL.createObjectURL(blob)
        } catch {
            blobOk = false
            return dataUrl
        }
        if (blobOk === null) {
            const ok = await testBlob(blobUrl)
            blobOk = ok
            if (!ok) {
                try {
                    URL.revokeObjectURL(blobUrl)
                } catch {
                    /* ignore */
                }
                return dataUrl
            }
        }
        return blobUrl
    }

    const load = url => {
        if (!isProxyCoverUrl(url)) return Promise.resolve('')
        if (resolved.has(url)) return Promise.resolve(resolved.get(url))
        if (inflight.has(url)) return inflight.get(url)
        const job = requestDataUrl(url)
            .then(dataUrl => (dataUrl ? toUsableUrl(dataUrl) : ''))
            .then(usable => (usable ? remember(url, usable) : ''))
            .catch(() => '')
            .finally(() => inflight.delete(url))
        inflight.set(url, job)
        return job
    }

    const getSync = url => resolved.get(url) || ''

    const rewriteTextSync = text => {
        if (typeof text !== 'string' || !resolved.size) return text
        let out = text
        for (const [orig, rep] of resolved) {
            if (rep && out.includes(orig)) out = out.split(orig).join(rep)
        }
        return out
    }

    const rewriteTextAsync = async text => {
        if (typeof text !== 'string' || !text) return text
        const urls = extractProxyCoverUrls(text).slice(0, COVER_URL_CAP)
        if (!urls.length) return text
        const missing = urls.filter(u => !resolved.has(u))
        if (missing.length) {
            let capTimer = 0
            const cap = new Promise(resolve => {
                capTimer = setTimeout(resolve, COVER_TIMEOUT_MS)
            })
            try {
                await Promise.race([Promise.all(missing.map(u => load(u))), cap])
            } finally {
                clearTimeout(capTimer)
            }
        }
        let out = text
        for (const orig of urls) {
            const rep = resolved.get(orig)
            if (rep && out.includes(orig)) out = out.split(orig).join(rep)
        }
        return out
    }

    const resolveReply = (id, dataUrl) => {
        const fn = waiters.get(id)
        if (fn) {
            waiters.delete(id)
            fn(dataUrl)
        }
    }

    return { getSync, load, rewriteTextSync, rewriteTextAsync, resolveReply }
}

const coverLoader = createCoverLoader()

const engine = createEngine(state, {
    onSeen,
    log: (...args) => console.log('[FckCensor VK]', ...args),
    onNameMiss: (...args) => probe.nameMiss(...args),
    onPatched: (...args) => probe.patched(...args),
    onObjectSeen: (o, matched) => probe.object(o, matched),
    onInserted: n => probe.inserted(n),
    onMaskedAlbum: (title, artist, count, ok) => probe.maskedTitle('альбом/плейлист', title, artist, 0, ok),
    onInsertNote: (url, text, kind) => probe.insertNote(url, text, kind),
    onArrayItem: (item, ix, matched) => probe.arrayItem(item, ix, matched),
    onTrack: (...args) => state.lyrics.note(...args),
    onLyrics: note => probe.lyrics(note),
    onAnswer: (method, params, done) => probe.answered(method, params, done),
    onCover: url => {
        probe.cover(url)
        if (isProxyCoverUrl(url)) coverLoader.load(url)
    },
    getUserId: () => Number(window.vk?.id) || 0,
    onSavedChange: data => emit(document, EVT_TO_EXT, { t: 'saved-update', data }),
})

installHooks({ state, engine, probe, covers: coverLoader })
installPlayerCoverFix({ state, covers: coverLoader })
installCspCoverFix({ state, covers: coverLoader })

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
        pageInited = true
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
        if (message.saved) hydrateSaved(message.saved)
        if (state.verbose) console.log(`[FckCensor VK] init: ${state.patches.size} overrides, ${state.names ? state.names.size : 0} names, saved=${state.saved.tracks.length}, enabled=${state.enabled}`)
        patchServerRenderedRows()
    } else if (message.t === 'saved-sync') {
        hydrateSaved(message.saved)
    } else if (message.t === 'stats-request') {
        emit(document, EVT_TO_EXT, {
            t: 'stats',
            id: message.id,
            data: { inited: pageInited, enabled: state.enabled, ...engine.stats },
        })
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
    } else if (message.t === 'cover') {
        coverLoader.resolveReply(message.id, message.dataUrl)
    } else if (message.t === 'delta') {
        for (const [key, patch] of message.set || []) state.patches.set(key, patch)
        for (const key of message.del || []) state.patches.delete(key)
    }
})

// The content script may start before or after this script; whichever comes second triggers a (re)send.
emit(document, EVT_TO_EXT, { t: 'hello' })
