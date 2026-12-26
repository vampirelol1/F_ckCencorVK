// Content script (isolated world). Owns the data: settings, remote list cache, local overrides.
// Pushes the merged table into the page-side script and keeps it up to date incrementally.

import { isProxyCoverUrl } from '../core/covers.js'
import { SAVED_LS_KEY, SAVED_STORAGE_KEY, applySavedUpdate, normalizeSavedStore, reconcileSavedStores } from '../core/library.js'
import { SpoofStore } from '../core/store.js'
import { EVT_TO_EXT, EVT_TO_PAGE, emit, listen } from '../core/protocol.js'
import { normalizeSettings, pageConfig } from '../core/settings.js'
import { isTrackKey } from '../core/ids.js'
import { openLocalDb } from './db.js'
import { createLocal } from './local.js'
import { createEditor } from './editor.js'

const store = new SpoofStore()
const seen = new Map() // key -> { key, title, artist } newest last
let settings = normalizeSettings(null)
let nameEntries = [] // lists keyed by Yandex ids, resolved to names by the service worker
let savedStore = normalizeSavedStore(null) // saved deleted tracks mirrored across chrome.storage.local + vk.ru localStorage
let lyricUrls = null // the addresses of lyrics files the list names (the page may only ask for these)
let ready = false
let local = null
let editor = null

const SEEN_LIMIT = 300

function readLocalStorageSaved() {
    try {
        const raw = window.localStorage.getItem(SAVED_LS_KEY)
        return raw ? JSON.parse(raw) : null
    } catch {
        return null
    }
}

function writeLocalStorageSaved(data) {
    try {
        window.localStorage.setItem(SAVED_LS_KEY, JSON.stringify(data))
    } catch {
        /* localStorage may be blocked or full; chrome.storage.local still keeps the copy */
    }
}

function pushFull() {
    emit(document, EVT_TO_PAGE, {
        t: 'init',
        cfg: pageConfig(settings),
        entries: store.exportForPage({ escapeText: settings.adapter.escapeText }),
        names: settings.nameMatch ? nameEntries : [],
        saved: savedStore,
    })
}

function pushKeys(keys) {
    if (!ready) return
    const set = []
    const del = []
    for (const key of keys) {
        const patch = store.pagePatch(key, { escapeText: settings.adapter.escapeText })
        if (patch) set.push([key, patch])
        else del.push(key)
    }
    emit(document, EVT_TO_PAGE, { t: 'delta', set, del })
}

function applySettings(next) {
    settings = normalizeSettings(next)
    store.setLite(settings.lite)
}

async function boot() {
    const stored = await chrome.storage.local.get(['settings', 'remote_entries', 'remote_names', SAVED_STORAGE_KEY])
    applySettings(stored.settings)
    store.setRemote(Array.isArray(stored.remote_entries) ? stored.remote_entries : [])
    nameEntries = Array.isArray(stored.remote_names) ? stored.remote_names : []
    const reconciled = reconcileSavedStores(stored[SAVED_STORAGE_KEY], readLocalStorageSaved())
    savedStore = reconciled.data
    if (reconciled.writeExt) chrome.storage.local.set({ [SAVED_STORAGE_KEY]: savedStore }).catch(() => {})
    if (reconciled.writeLs) writeLocalStorageSaved(savedStore)
    try {
        const db = await openLocalDb()
        local = createLocal({ db, store, push: pushKeys })
        await local.load()
    } catch (error) {
        // IndexedDB can be unavailable (private mode, blocked storage). Remote lists keep working.
        console.warn('[FckCensor VK] local storage unavailable:', error)
        local = createLocal({ db: { all: async () => [], put: async () => {}, remove: async () => {}, clear: async () => {} }, store, push: pushKeys })
    }
    editor = createEditor({ local, store, getSeen: () => [...seen.values()].reverse(), getCurrentTrack: requestCurrentTrack })
    ready = true
    pushFull()
}

// ---- page -> extension ----
// Diagnostic reports asked for by the popup. The page's answer is untrusted text that is only ever shown to the user.
const reportWaiters = new Map()
const REPORT_LIMIT = 200_000

function requestReport() {
    return new Promise(resolve => {
        const id = String(Math.random()).slice(2)
        const timer = setTimeout(() => {
            reportWaiters.delete(id)
            resolve(null)
        }, 2000)
        reportWaiters.set(id, data => {
            clearTimeout(timer)
            resolve(data)
        })
        emit(document, EVT_TO_PAGE, { t: 'report-request', id })
    })
}

const currentTrackWaiters = new Map()

function requestCurrentTrack() {
    return new Promise(resolve => {
        const id = String(Math.random()).slice(2)
        const timer = setTimeout(() => {
            currentTrackWaiters.delete(id)
            resolve(null)
        }, 500)
        currentTrackWaiters.set(id, track => {
            clearTimeout(timer)
            resolve(track)
        })
        emit(document, EVT_TO_PAGE, { t: 'current-track-request', id })
    })
}

const statsWaiters = new Map()

function requestPageStats() {
    return new Promise(resolve => {
        const id = String(Math.random()).slice(2)
        const timer = setTimeout(() => {
            statsWaiters.delete(id)
            resolve(null)
        }, 300)
        statsWaiters.set(id, data => {
            clearTimeout(timer)
            resolve(data)
        })
        emit(document, EVT_TO_PAGE, { t: 'stats-request', id })
    })
}

listen(document, EVT_TO_EXT, message => {
    if (message.t === 'report') {
        const waiter = reportWaiters.get(message.id)
        if (waiter) {
            reportWaiters.delete(message.id)
            waiter(message.data)
        }
    } else if (message.t === 'stats') {
        const waiter = statsWaiters.get(message.id)
        if (waiter) {
            statsWaiters.delete(message.id)
            waiter(message.data)
        }
    } else if (message.t === 'current-track') {
        const waiter = currentTrackWaiters.get(message.id)
        if (!waiter) return
        currentTrackWaiters.delete(message.id)
        const raw = message.track
        if (!raw || typeof raw !== 'object' || !isTrackKey(raw.key)) return waiter(null)
        const track = {
            key: raw.key,
            title: String(raw.title || '').slice(0, 200),
            artist: String(raw.artist || '').slice(0, 200),
            durationSec: Number(raw.durationSec) > 0 ? Math.round(Number(raw.durationSec)) : 0,
        }
        if (track.title && track.artist && !seen.has(track.key)) {
            seen.set(track.key, { key: track.key, title: track.title, artist: track.artist })
            while (seen.size > SEEN_LIMIT) seen.delete(seen.keys().next().value)
        }
        waiter(track)
    } else if (message.t === 'lyrics') {
        // the page names an address (only one that the list itself contains is passed on) or track metadata for LRCLIB fallback
        lyricUrls ??= new Set(nameEntries.filter(e => e && typeof e.ly === 'string').map(e => e.ly))
        const reply = res => {
            const lines = res && Array.isArray(res.lines) ? res.lines : null
            const timestamps = res && Array.isArray(res.timestamps) ? res.timestamps : []
            const source = res && typeof res.source === 'string' ? res.source : ''
            const trace = res && typeof res.trace === 'string' ? res.trace : ''
            emit(document, EVT_TO_PAGE, { t: 'lyrics', id: message.id, lines, timestamps, source, trace })
        }
        const url = typeof message.url === 'string' && lyricUrls.has(message.url) ? message.url : ''
        const title = typeof message.title === 'string' ? message.title.slice(0, 200) : ''
        const artist = typeof message.artist === 'string' ? message.artist.slice(0, 200) : ''
        const duration = Number(message.duration) || 0
        if (!url && (!title || !artist)) return reply({ lines: null, source: '', trace: 'no-meta' })
        chrome.runtime.sendMessage({ type: 'fck:lyrics', url, title, artist, duration }).then(
            answer => reply(answer),
            () => reply({ lines: null, source: '', trace: 'worker-err' }),
        )
    } else if (message.t === 'cover') {
        const id = message.id
        const url = typeof message.url === 'string' ? message.url : ''
        if (!isProxyCoverUrl(url)) {
            emit(document, EVT_TO_PAGE, { t: 'cover', id, url: '', dataUrl: '' })
            return
        }
        chrome.runtime.sendMessage({ type: 'fck:cover', url }).then(
            answer => emit(document, EVT_TO_PAGE, { t: 'cover', id, url, dataUrl: typeof answer?.dataUrl === 'string' ? answer.dataUrl : '' }),
            () => emit(document, EVT_TO_PAGE, { t: 'cover', id, url, dataUrl: '' }),
        )
    } else if (message.t === 'saved-update') {
        const res = applySavedUpdate(savedStore, message.data)
        if (res.changed) {
            savedStore = res.data
            chrome.storage.local.set({ [SAVED_STORAGE_KEY]: savedStore }).catch(() => {})
            writeLocalStorageSaved(savedStore)
        }
    } else if (message.t === 'hello') {
        if (ready) pushFull() // otherwise boot() pushes as soon as it is ready
    } else if (message.t === 'seen' && Array.isArray(message.items)) {
        for (const item of message.items) {
            if (!Array.isArray(item) || !isTrackKey(item[0])) continue
            const [key, title, artist] = item
            seen.delete(key)
            seen.set(key, { key, title: String(title), artist: String(artist) })
        }
        while (seen.size > SEEN_LIMIT) seen.delete(seen.keys().next().value)
        editor?.onSeen()
    }
})

// ---- storage changes (settings / downloaded list) ----
chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !ready) return
    let full = false
    if (changes.settings) {
        applySettings(changes.settings.newValue)
        full = true
    }
    if (changes.remote_entries) {
        store.setRemote(Array.isArray(changes.remote_entries.newValue) ? changes.remote_entries.newValue : [])
        full = true
    }
    if (changes.remote_names) {
        nameEntries = Array.isArray(changes.remote_names.newValue) ? changes.remote_names.newValue : []
        lyricUrls = null
        full = true
    }
    if (changes[SAVED_STORAGE_KEY]) {
        const next = normalizeSavedStore(changes[SAVED_STORAGE_KEY].newValue)
        if (next.updatedAt > savedStore.updatedAt) {
            savedStore = next
            writeLocalStorageSaved(savedStore)
            emit(document, EVT_TO_PAGE, { t: 'saved-sync', saved: savedStore })
        }
    }
    if (full) pushFull()
})

// ---- popup / background -> content ----
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'fck:open-editor') {
        if (!ready) return sendResponse({ ok: false, error: 'not-ready' })
        editor.open(typeof message.key === 'string' ? message.key : undefined)
        return sendResponse({ ok: true })
    }
    if (message?.type === 'fck:report') {
        requestReport().then(data => {
            if (data === null || typeof data !== 'object') return sendResponse({ ok: false, error: 'page-silent' })
            let text = JSON.stringify(data)
            if (text.length > REPORT_LIMIT) text = JSON.stringify({ truncated: true })
            sendResponse({ ok: true, data: JSON.parse(text), ready, local: store.localSize, remote: store.remoteSize, names: nameEntries.length, seen: seen.size })
        })
        return true
    }
    if (message?.type === 'fck:status') {
        requestPageStats().then(stats => {
            sendResponse({
                ok: true,
                ready,
                local: store.localSize,
                remote: store.remoteSize,
                names: nameEntries.length,
                seen: seen.size,
                pageReady: Boolean(stats?.inited),
                pageEnabled: stats ? stats.enabled !== false : settings.enabled,
                found: Number(stats?.found) || 0,
                patched: Number(stats?.patched) || 0,
                inserted: Number(stats?.inserted) || 0,
            })
        })
        return true
    }
})

boot().catch(error => console.error('[FckCensor VK] failed to start', error))
