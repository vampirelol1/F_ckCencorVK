// Settings shared by popup, background, content script and (as a trimmed copy) the page-side hooks.

import { DEFAULT_INDEX } from './audio-item.js'
import { safeUrl } from './list.js'

export const SECONDARY_LIST_URL = 'https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/list_v2.json'

export const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    lite: false, // lite mode: only audio replacement, no text/cover overrides
    verbose: false, // messages in the console of the VK tab (no switch in the popup; the report is always as detailed as it can be)
    listUrl: 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/list_v2.json', // community list of FckCensor (see src/core/list.js for the formats); empty = own replacements only
    refreshHours: 6,
    nameMatch: true, // recognise tracks of FckCensor-style lists by artist + title
    markReplaced: true, // a sign after the title of replaced tracks
    insertTracks: true, // add the list's tracks that VK does not show to an artist's track list
    yandexToken: '', // optional OAuth token for api.music.yandex.net, only needed when anonymous requests are refused
    adapter: Object.freeze({
        escapeText: true, // legacy VK renders titles with innerHTML, so overrides are HTML-escaped
        jsonPattern: 'audio|music|al_|catalog|playlist|mix|batch\\.call|lyric', // only responses whose URL matches are parsed as JSON (batch.call carries the track lists of albums and VK Mix)
        index: {}, // overrides for positions in VK's audio item array, e.g. {"title": 3}
    }),
})

// Older versions stored their default pattern with the other settings; move those users to the current default.
const OLD_DEFAULT_PATTERNS = new Set(['audio|music|al_', 'audio|music|al_|catalog|playlist|mix', 'audio|music|al_|catalog|playlist|mix|batch\\.call'])

const INDEX_KEYS = Object.keys(DEFAULT_INDEX)

/**
 * Whatever the user pasted -> the bare OAuth token, or '' when it does not look like one.
 * People paste the whole address (`https://music.yandex.ru/#access_token=XXX&token_type=bearer&expires_in=…`),
 * a header (`OAuth XXX`) or the token in quotes; all of those are accepted.
 */
export function cleanToken(raw) {
    if (typeof raw !== 'string') return ''
    let t = raw.trim()
    const fromUrl = t.match(/access_token=([^&\s"'#]+)/i)
    if (fromUrl) t = fromUrl[1]
    try {
        t = decodeURIComponent(t)
    } catch {
        /* keep as is */
    }
    t = t.replace(/^["'`\s]+|["'`\s]+$/g, '').replace(/^(?:oauth|bearer)\s+/i, '').trim()
    return /^[\w.~+\-]{1,300}$/.test(t) ? t : ''
}

/** Merge the stored value over the defaults and repair anything invalid. Never throws. */
export function normalizeSettings(raw) {
    const r = raw && typeof raw === 'object' ? raw : {}
    const a = r.adapter && typeof r.adapter === 'object' ? r.adapter : {}
    const index = {}
    if (a.index && typeof a.index === 'object') {
        for (const k of INDEX_KEYS) if (Number.isInteger(a.index[k]) && a.index[k] >= 0 && a.index[k] <= 60) index[k] = a.index[k]
    }
    const hours = Number(r.refreshHours)
    return {
        enabled: r.enabled !== false,
        lite: r.lite === true,
        verbose: r.verbose === true,
        listUrl: typeof r.listUrl === 'string' ? (r.listUrl ? safeUrl(r.listUrl) || '' : '') : DEFAULT_SETTINGS.listUrl,
        nameMatch: r.nameMatch !== false,
        markReplaced: r.markReplaced !== false,
        insertTracks: r.insertTracks !== false,
        yandexToken: cleanToken(r.yandexToken),
        refreshHours: Number.isFinite(hours) ? Math.min(168, Math.max(1, Math.round(hours))) : DEFAULT_SETTINGS.refreshHours,
        adapter: {
            escapeText: a.escapeText !== false,
            jsonPattern: validPattern(a.jsonPattern) && !OLD_DEFAULT_PATTERNS.has(a.jsonPattern) ? a.jsonPattern : DEFAULT_SETTINGS.adapter.jsonPattern,
            index,
        },
    }
}

export function validPattern(p) {
    if (typeof p !== 'string' || p.length === 0 || p.length > 200) return false
    try {
        new RegExp(p, 'i')
        return true
    } catch {
        return false
    }
}

export const effectiveIndex = settings => ({ ...DEFAULT_INDEX, ...settings.adapter.index })

/** The slice of settings the page-side hooks need. */
export function pageConfig(settings) {
    return { enabled: settings.enabled, debug: true, verbose: settings.verbose, insert: settings.insertTracks, mark: settings.markReplaced, ix: effectiveIndex(settings), jsonPattern: settings.adapter.jsonPattern }
}

/** True when track list and names are ready (or the remote list is disabled by the user). */
export function isListReady({ settings, remoteMeta, yandexMeta } = {}) {
    const s = normalizeSettings(settings)
    if (!s.listUrl) return true
    if (!remoteMeta || !remoteMeta.checkedAt) return false
    if (remoteMeta.kind === 'yandex') {
        const total = Number(yandexMeta?.total ?? remoteMeta.count) || 0
        const matchable = Number(yandexMeta?.matchable) || 0
        if (matchable <= 0) return false
        if (total > 0 && matchable * 2 < total) return false
        return true
    }
    return Number(remoteMeta.count) > 0
}
