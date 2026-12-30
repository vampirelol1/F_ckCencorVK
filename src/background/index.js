// Service worker: downloads the optional override list and caches it.
//
// Why a cache matters: the original addon loads its list from GitHub on every start and has nothing to fall back on
// when the host is blocked. Here the last good list stays in storage and keeps working, a refresh is conditional
// (ETag / 304), and a failed refresh only records the error.

import { isProxyCoverUrl } from '../core/covers.js'
import { compileExtraNames, compileList, compileYandexList, isYandexList, mergeExtraLists, mergeYandexCandidates, safeUrl } from '../core/list.js'
import bundledExtra from '../../list/extra.json'
import { buildNameEntries } from '../core/names.js'
import { rebuildNames, resolveNames } from './names.js'
import { DEFAULT_SETTINGS, SECONDARY_LIST_URL, isListReady, normalizeSettings } from '../core/settings.js'
import { loadLyrics, searchLyrics } from './lyrics.js'
import { UPDATE_ALARM, applyStaged, checkForUpdate, reloadSoon, repoFileUrl } from './selfupdate.js'

const ALARM = 'fckcensor-vk-refresh'
const MAX_BYTES = 32 * 1024 * 1024
const SLASH_ICON = { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' }
const READY_ICON = { 16: 'icons/ready-16.png', 32: 'icons/ready-32.png', 48: 'icons/ready-48.png', 128: 'icons/ready-128.png' }

async function syncActionIcon() {
    try {
        const { settings, remote_meta, yandex_meta } = await chrome.storage.local.get(['settings', 'remote_meta', 'yandex_meta'])
        const ready = isListReady({ settings, remoteMeta: remote_meta, yandexMeta: yandex_meta })
        await chrome.action.setIcon({ path: ready ? READY_ICON : SLASH_ICON })
    } catch {
        /* ignore in environments without action API */
    }
}

async function getSettings() {
    const { settings } = await chrome.storage.local.get('settings')
    return normalizeSettings(settings)
}

async function getMeta() {
    const { remote_meta } = await chrome.storage.local.get('remote_meta')
    return remote_meta || {}
}

const clearList = async () => {
    await chrome.storage.local.set({ native_entries: [], remote_meta: {}, yandex_candidates: [], primary_candidates: [], secondary_candidates: [], secondary_meta: {}, yandex_meta: {} })
    await publishRemote()
    await rebuildNames()
}

const setMeta = patch => getMeta().then(meta => chrome.storage.local.set({ remote_meta: { ...meta, ...patch } }))

// New tracks of the list need their names. Done in the background, but only when the access to the Yandex API was already granted:
// asking for it needs a click in the popup.
async function autoResolveNames() {
    try {
        const { yandex_api_base: custom } = await chrome.storage.local.get('yandex_api_base')
        const origin = new URL(typeof custom === 'string' && safeUrl(custom) ? custom : 'https://api.music.yandex.net').origin + '/*'
        if (await chrome.permissions.contains({ origins: [origin] })) await resolveNames()
    } catch {
        /* the popup shows the reason when the user asks */
    }
}

// Replacements accepted by the repository owner (list/extra.json in the extension's repository): they apply to everyone and win over
// the community list, because they are keyed by the VK track itself.
const EXTRA_PATH = 'list/extra.json'
const BUNDLED_EXTRA_SIG = JSON.stringify([
    Object.keys(bundledExtra?.tracks || {}).length,
    Array.isArray(bundledExtra?.byName) ? bundledExtra.byName.length : 0,
    ...(Array.isArray(bundledExtra?.byName) ? bundledExtra.byName.map(x => `${x.title}|${x.year || 0}|${x.date || ''}`) : []),
])

async function applyExtraJson(remoteJson, metaPatch = {}) {
    const extVersion = chrome.runtime.getManifest().version
    const merged = mergeExtraLists(remoteJson, bundledExtra)
    const { entries } = compileList(merged, { extVersion })
    const { candidates: extraCandidates } = compileExtraNames(merged, { extVersion })
    const { entries: extraNames } = buildNameEntries(extraCandidates, {})
    await chrome.storage.local.set({
        extra_entries: [...entries],
        extra_names: extraNames,
        extra_remote: remoteJson || null,
        extra_meta: { ...metaPatch, bundledSig: BUNDLED_EXTRA_SIG, extVersion, count: entries.size + extraNames.length },
    })
}

async function ensureBundledExtras() {
    try {
        const { extra_meta: old = {}, extra_remote: remoteJson = null } = await chrome.storage.local.get(['extra_meta', 'extra_remote'])
        const extVersion = chrome.runtime.getManifest().version
        if (old.bundledSig === BUNDLED_EXTRA_SIG && old.extVersion === extVersion) return
        await applyExtraJson(remoteJson, { etag: old.etag || '', checkedAt: old.checkedAt || Date.now(), error: old.error || '' })
        await publishRemote()
        await rebuildNames()
    } catch {
        /* keep existing cache */
    }
}

async function publishRemote() {
    const { remote_meta: meta, extra_entries: extra } = await chrome.storage.local.get(['remote_meta', 'extra_entries'])
    const extras = Array.isArray(extra) ? extra : []
    if (!meta || meta.kind === 'yandex' || !meta.kind) {
        await chrome.storage.local.set({ remote_entries: extras })
    } else {
        const { native_entries: own } = await chrome.storage.local.get('native_entries')
        await chrome.storage.local.set({ remote_entries: [...(Array.isArray(own) ? own : []), ...extras] })
    }
}

export async function refreshExtras({ force = false } = {}) {
    try {
        const { extra_meta: old = {}, extra_remote: extraRemote = null } = await chrome.storage.local.get(['extra_meta', 'extra_remote'])
        const extVersion = chrome.runtime.getManifest().version
        const headers = force || !old.etag ? {} : { 'If-None-Match': old.etag }
        const response = await fetch(await repoFileUrl(EXTRA_PATH), { headers, cache: 'no-store', credentials: 'omit', redirect: 'follow' })
        if (response.status === 304) {
            if (old.bundledSig !== BUNDLED_EXTRA_SIG || old.extVersion !== extVersion) {
                await applyExtraJson(extraRemote, { etag: old.etag || '', checkedAt: Date.now(), error: '' })
            } else {
                await chrome.storage.local.set({ extra_meta: { ...old, checkedAt: Date.now(), error: '' } })
            }
            return
        }
        if (response.status === 404) {
            await applyExtraJson(null, { etag: '', checkedAt: Date.now(), error: '' })
        } else {
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('Файл замен слишком большой')
            const text = await response.text()
            if (text.length > MAX_BYTES) throw new Error('Файл замен слишком большой')
            const json = JSON.parse(text)
            await applyExtraJson(json, { etag: response.headers.get('etag') || '', checkedAt: Date.now(), error: '' })
        }
    } catch (error) {
        // keep what we have, still guaranteeing bundled extras are applied
        const msg = String((error && error.message) || error)
        const { extra_meta: old = {}, extra_remote: extraRemote = null } = await chrome.storage.local.get(['extra_meta', 'extra_remote'])
        const extVersion = chrome.runtime.getManifest().version
        if (old.bundledSig !== BUNDLED_EXTRA_SIG || old.extVersion !== extVersion) {
            await applyExtraJson(extraRemote, { etag: old.etag || '', checkedAt: Date.now(), error: msg })
        } else {
            await chrome.storage.local.set({ extra_meta: { ...old, checkedAt: Date.now(), error: msg } })
        }
    } finally {
        await publishRemote()
        await rebuildNames()
    }
}

export async function refreshList(options = {}) {
    const result = await refreshMain(options)
    await refreshExtras(options)
    return result
}

async function fetchSecondaryYandexList({ force = false } = {}) {
    const { secondary_meta: old = {}, secondary_candidates: oldRaw } = await chrome.storage.local.get(['secondary_meta', 'secondary_candidates'])
    const oldCandidates = Array.isArray(oldRaw) ? oldRaw : []
    const headers = {}
    if (!force && old.url === SECONDARY_LIST_URL && old.etag) headers['If-None-Match'] = old.etag
    try {
        const response = await fetch(SECONDARY_LIST_URL, { headers, cache: 'no-store', credentials: 'omit', redirect: 'follow' })
        if (response.status === 304) {
            await chrome.storage.local.set({ secondary_meta: { ...old, url: SECONDARY_LIST_URL, checkedAt: Date.now(), error: '' } })
            return { candidates: oldCandidates, changed: false }
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('Второй список слишком большой')
        const text = await response.text()
        if (text.length > MAX_BYTES) throw new Error('Второй список слишком большой')
        let json
        try {
            json = JSON.parse(text)
        } catch {
            throw new Error('Ответ второго списка не является JSON')
        }
        if (!isYandexList(json)) throw new Error('Второй список не в формате FckCensor')
        const { candidates } = compileYandexList(json)
        await chrome.storage.local.set({
            secondary_candidates: candidates,
            secondary_meta: { url: SECONDARY_LIST_URL, etag: response.headers.get('etag') || '', fetchedAt: Date.now(), checkedAt: Date.now(), count: candidates.length, error: '' },
        })
        return { candidates, changed: true }
    } catch (error) {
        const msg = String((error && error.message) || error)
        await chrome.storage.local.set({ secondary_meta: { ...old, url: SECONDARY_LIST_URL, checkedAt: Date.now(), error: msg } })
        return { candidates: oldCandidates, changed: false }
    }
}

async function refreshMain({ force = false } = {}) {
    const settings = await getSettings()
    const meta = await getMeta()
    const useSecondary = settings.listUrl === DEFAULT_SETTINGS.listUrl && Boolean(SECONDARY_LIST_URL)

    if (!settings.listUrl) {
        if (meta.url) await clearList()
        return { ok: true, skipped: true }
    }
    if (meta.url && meta.url !== settings.listUrl) {
        // a different list: drop the old one right away, it must not leak into the new setup
        await clearList()
        meta.etag = ''
    }

    const headers = {}
    if (!force && meta.url === settings.listUrl && meta.etag) headers['If-None-Match'] = meta.etag
    try {
        const response = await fetch(settings.listUrl, { headers, cache: 'no-store', credentials: 'omit', redirect: 'follow' })
        if (response.status === 304) {
            if (useSecondary && meta.kind === 'yandex') {
                const sec = await fetchSecondaryYandexList({ force })
                if (sec.changed || (!meta.secondaryMerged && sec.candidates.length)) {
                    const { primary_candidates: storedPrimary, yandex_candidates: storedYandex } = await chrome.storage.local.get(['primary_candidates', 'yandex_candidates'])
                    const primary = Array.isArray(storedPrimary) && storedPrimary.length ? storedPrimary : Array.isArray(storedYandex) ? storedYandex : []
                    const merged = mergeYandexCandidates(primary, sec.candidates)
                    await chrome.storage.local.set({
                        primary_candidates: primary,
                        yandex_candidates: merged.candidates,
                    })
                    await setMeta({ checkedAt: Date.now(), error: '', count: merged.candidates.length, secondaryCount: merged.added, secondaryMerged: true })
                    const names = await rebuildNames()
                    if (!force) autoResolveNames()
                    return { ok: true, kind: 'yandex', count: merged.candidates.length, added: merged.added, ...names }
                }
            }
            await setMeta({ checkedAt: Date.now(), error: '' })
            return { ok: true, unchanged: true }
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('Список слишком большой')
        const text = await response.text()
        if (text.length > MAX_BYTES) throw new Error('Список слишком большой')

        let json
        try {
            json = JSON.parse(text)
        } catch {
            throw new Error('Ответ не является JSON')
        }
        const common = { url: settings.listUrl, etag: response.headers.get('etag') || '', fetchedAt: Date.now(), checkedAt: Date.now(), error: '' }
        if (isYandexList(json)) {
            // list of the original addon: keyed by Yandex ids, so it is matched by name (see core/names.js)
            const { candidates: primary, stats } = compileYandexList(json)
            let finalCandidates = primary
            let added = 0
            let secondaryMerged = false
            if (useSecondary) {
                const sec = await fetchSecondaryYandexList({ force })
                const merged = mergeYandexCandidates(primary, sec.candidates)
                finalCandidates = merged.candidates
                added = merged.added
                secondaryMerged = sec.candidates.length > 0
            }
            const toSet = {
                remote_entries: [],
                native_entries: [],
                primary_candidates: primary,
                yandex_candidates: finalCandidates,
                remote_meta: { ...common, kind: 'yandex', count: finalCandidates.length, stats, secondaryCount: added, secondaryMerged },
            }
            if (!useSecondary) toSet.secondary_candidates = []
            await chrome.storage.local.set(toSet)
            const names = await rebuildNames()
            if (!force) autoResolveNames()
            return { ok: true, kind: 'yandex', count: finalCandidates.length, stats, ...names }
        }
        const { entries, stats } = compileList(json, { extVersion: chrome.runtime.getManifest().version })
        await chrome.storage.local.set({ remote_entries: [...entries], native_entries: [...entries], primary_candidates: [], secondary_candidates: [], yandex_candidates: [], remote_names: [], remote_meta: { ...common, kind: 'native', count: entries.size, stats } })
        return { ok: true, count: entries.size, stats }
    } catch (error) {
        // keep whatever list we already have
        const message = String((error && error.message) || error)
        await setMeta({ url: meta.url || settings.listUrl, checkedAt: Date.now(), error: message })
        return { ok: false, error: message }
    }
}

async function scheduleAlarm() {
    const { refreshHours } = await getSettings()
    await chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: Math.max(60, refreshHours * 60) })
}

// Chrome does not guarantee that alarms survive a browser restart, so make sure ours exists whenever the worker starts.
chrome.alarms.get(ALARM).then(alarm => {
    if (!alarm) scheduleAlarm()
})

// The extension looks for its own update on GitHub once an hour.
const scheduleUpdateCheck = () => chrome.alarms.create(UPDATE_ALARM, { delayInMinutes: 2, periodInMinutes: 60 })
chrome.alarms.get(UPDATE_ALARM).then(alarm => {
    if (!alarm) scheduleUpdateCheck()
})

syncActionIcon()
ensureBundledExtras()

chrome.runtime.onStartup.addListener(() => {
    syncActionIcon()
})

chrome.runtime.onInstalled.addListener(async details => {
    scheduleUpdateCheck()
    const { settings } = await chrome.storage.local.get('settings')
    if (!settings) await chrome.storage.local.set({ settings: DEFAULT_SETTINGS })
    await scheduleAlarm()
    await syncActionIcon()
    if (details.reason === 'install' || details.reason === 'update') refreshList({ force: details.reason === 'update' }).then(() => autoResolveNames())
    // the name index of an older version lacks the names as written that added tracks need: rebuild it from what is stored
    if (details.reason === 'update') rebuildNames().catch(() => {})
})

chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === ALARM) refreshList()
    if (alarm.name === UPDATE_ALARM) {
        checkForUpdate({ auto: true }).then(result => {
            if (result.installed) reloadSoon()
        })
    }
})

chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return
    if (changes.settings) {
        const before = normalizeSettings(changes.settings.oldValue)
        const after = normalizeSettings(changes.settings.newValue)
        if (before.refreshHours !== after.refreshHours) scheduleAlarm()
    }
    if (changes.settings || changes.remote_meta || changes.yandex_meta) syncActionIcon()
})

const COVER_MAX_BYTES = 2 * 1024 * 1024
const COVER_CACHE_LIMIT = 300
const COVER_TIMEOUT_MS = 8000
const coverCache = new Map() // url -> dataUrl
const coverInflight = new Map() // url -> Promise<string>

function bytesToBase64(bytes) {
    let binary = ''
    const chunk = 8192
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
    }
    return btoa(binary)
}

async function fetchCoverDataUrl(url) {
    if (!isProxyCoverUrl(url)) return ''
    if (coverCache.has(url)) {
        const hit = coverCache.get(url)
        coverCache.delete(url)
        coverCache.set(url, hit)
        return hit
    }
    if (coverInflight.has(url)) return coverInflight.get(url)
    const job = (async () => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), COVER_TIMEOUT_MS)
        try {
            const response = await fetch(url, { credentials: 'omit', redirect: 'follow', signal: controller.signal })
            if (!response.ok) return ''
            const rawType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
            if (!rawType.startsWith('image/')) return ''
            if (Number(response.headers.get('content-length')) > COVER_MAX_BYTES) return ''
            const buf = await response.arrayBuffer()
            if (!buf.byteLength || buf.byteLength > COVER_MAX_BYTES) return ''
            const dataUrl = `data:${rawType};base64,${bytesToBase64(new Uint8Array(buf))}`
            coverCache.delete(url)
            coverCache.set(url, dataUrl)
            while (coverCache.size > COVER_CACHE_LIMIT) coverCache.delete(coverCache.keys().next().value)
            return dataUrl
        } catch {
            return ''
        } finally {
            clearTimeout(timer)
            coverInflight.delete(url)
        }
    })()
    coverInflight.set(url, job)
    return job
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'fck:cover') {
        fetchCoverDataUrl(message.url).then(dataUrl => sendResponse({ dataUrl: dataUrl || '' }))
        return true
    }
    if (message?.type === 'fck:resolve-names') {
        resolveNames().then(sendResponse)
        return true
    }
    if (message?.type === 'fck:lyrics') {
        const resolve = async () => {
            if (typeof message.url === 'string' && message.url) {
                const res = await loadLyrics(message.url)
                if (res && Array.isArray(res.lines) && res.lines.length) {
                    const ts = Array.isArray(res.timestamps) ? res.timestamps : []
                    return { lines: res.lines, timestamps: ts, source: 'list', trace: `list:ok${ts.length >= 2 ? ':sync' : ''}` }
                }
            }
            if (typeof message.title === 'string' && message.title && typeof message.artist === 'string' && message.artist) {
                return await searchLyrics({ title: message.title, artist: message.artist, duration: message.duration })
            }
            return { lines: null, timestamps: [], source: '', trace: message.url ? 'list:miss' : 'no-meta' }
        }
        resolve().then(sendResponse)
        return true
    }
    if (message?.type === 'fck:selfupdate-check') {
        checkForUpdate({ auto: message.auto === true }).then(result => {
            if (result.installed) reloadSoon()
            sendResponse(result)
        })
        return true
    }
    if (message?.type === 'fck:selfupdate-apply') {
        // from the popup: install now when the folder is already allowed, otherwise say what is missing
        applyStaged({ ask: false }).then(result => {
            if (result.ok) reloadSoon()
            sendResponse(result)
        })
        return true
    }
    if (message?.type === 'fck:refresh') {
        refreshList({ force: message.force === true }).then(sendResponse)
        return true // async response
    }
})

chrome.commands.onCommand.addListener(async command => {
    if (command !== 'open-editor') return
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
    if (tab?.id !== undefined) chrome.tabs.sendMessage(tab.id, { type: 'fck:open-editor' }).catch(() => {})
})
