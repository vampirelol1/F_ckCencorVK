// Parsing and validation of override lists.
//
// A list is untrusted input: its URLs end up in the page's audio player and its strings end up in VK's DOM.
// So every field is whitelisted, length-capped and URL-checked before it reaches the store.
//
// List format (schema 1):
// {
//   "schema": 1,
//   "sources": [                       // optional; the root object itself is treated as one source otherwise
//     {
//       "minVersion": "0.1.0",         // optional, source is skipped on older extension versions
//       "tracks": {
//         "-2001_456": { "title": "...", "artist": "...", "subtitle": "...", "covers": ["https://..."],
//                        "url": "https://.../file.mp3", "durationSec": 187 }
//       },
//       "audioStorages": [             // compact way to point many tracks at one CDN
//         { "urlTemplate": "https://cdn.example/%%.mp3",
//           "tracks": ["-2001_456", { "key": "-2001_457", "file": "custom-name", "durationSec": 200 }] }
//       ]
//     }
//   ]
// }

import { isTrackKey } from './ids.js'
import { cleanText, compareVersions } from './text.js'

export const LIMITS = Object.freeze({ maxEntries: 200_000, text: 512, url: 2048, covers: 8, maxDuration: 86_400 })

/** @returns {string|null} normalised URL or null when it is not allowed */
export function safeUrl(value, { allowBlob = false } = {}) {
    if (typeof value !== 'string' || value.length > LIMITS.url) return null
    let u
    try {
        u = new URL(value)
    } catch {
        return null
    }
    if (u.username || u.password) return null
    if (u.protocol === 'https:') return u.href
    if (allowBlob && u.protocol === 'blob:') return u.href
    return null
}

/**
 * Whitelist and normalise one patch. Returns null when nothing usable is left.
 * `ignoreRemote` is meaningful only for local patches and is kept only when `local` is set.
 */
export function sanitizePatch(raw, { local = false, allowBlob = false } = {}) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
    const out = {}
    for (const field of ['title', 'artist', 'subtitle']) {
        if (typeof raw[field] === 'string') {
            const text = cleanText(raw[field])
            if (text.length > 0 && text.length <= LIMITS.text) out[field] = text
        }
    }
    const coverList = Array.isArray(raw.covers) ? raw.covers : typeof raw.cover === 'string' ? [raw.cover] : null
    if (coverList) {
        const covers = coverList.slice(0, LIMITS.covers).map(c => safeUrl(c)).filter(Boolean)
        if (covers.length) out.covers = covers
    }
    if (raw.url !== undefined) {
        const url = safeUrl(raw.url, { allowBlob })
        if (url) out.url = url
    }
    if (Number.isInteger(raw.durationSec) && raw.durationSec > 0 && raw.durationSec <= LIMITS.maxDuration) out.durationSec = raw.durationSec
    if (local && raw.ignoreRemote === true) out.ignoreRemote = true
    return Object.keys(out).length ? out : null
}

/**
 * Compile a parsed list into a flat Map<key, patch>.
 * Everything is resolved here once (storages expanded, URLs validated), so lookups afterwards are O(1).
 * Earlier sources and explicit `tracks` entries win over later sources and storage-derived URLs.
 * @returns {{entries: Map<string, object>, stats: {sources:number, skippedSources:number, tracks:number, rejected:number}}}
 */
export function compileList(json, { extVersion = '0.0.0' } = {}) {
    const entries = new Map()
    const stats = { sources: 0, skippedSources: 0, tracks: 0, rejected: 0 }
    if (json === null || typeof json !== 'object') throw new Error('Список должен быть JSON-объектом')
    if (json.schema !== undefined && json.schema !== 1) throw new Error(`Неподдерживаемая версия схемы списка: ${json.schema}`)

    const sources = Array.isArray(json.sources) ? json.sources : [json]
    const full = () => entries.size >= LIMITS.maxEntries

    for (const source of sources) {
        if (source === null || typeof source !== 'object') continue
        if (typeof source.minVersion === 'string' && compareVersions(extVersion, source.minVersion) < 0) {
            stats.skippedSources++
            continue
        }
        stats.sources++

        if (source.tracks && typeof source.tracks === 'object') {
            for (const [key, raw] of Object.entries(source.tracks)) {
                if (full()) break
                const patch = isTrackKey(key) ? sanitizePatch(raw) : null
                if (!patch) {
                    stats.rejected++
                    continue
                }
                if (!entries.has(key)) entries.set(key, patch)
            }
        }

        if (Array.isArray(source.audioStorages)) {
            for (const storage of source.audioStorages) {
                const template = storage && typeof storage.urlTemplate === 'string' ? storage.urlTemplate : null
                if (!template || !template.includes('%%') || !Array.isArray(storage.tracks)) continue
                for (const item of storage.tracks) {
                    if (full()) break
                    const obj = typeof item === 'string' ? { key: item } : item
                    const key = obj && obj.key
                    if (!isTrackKey(key)) {
                        stats.rejected++
                        continue
                    }
                    const file = typeof obj.file === 'string' && obj.file ? obj.file : key
                    const url = safeUrl(template.split('%%').join(encodeURIComponent(file)))
                    if (!url) {
                        stats.rejected++
                        continue
                    }
                    const derived = { url }
                    if (Number.isInteger(obj.durationSec) && obj.durationSec > 0 && obj.durationSec <= LIMITS.maxDuration) derived.durationSec = obj.durationSec
                    // explicit entries keep priority; storage only fills what they do not define
                    entries.set(key, { ...derived, ...entries.get(key) })
                }
            }
        }
    }
    stats.tracks = entries.size
    return { entries, stats }
}

// ---------- lists of the ORIGINAL addon (keyed by Yandex Music track ids) ----------
//
// {
//   "sources": [{
//     "tracks": { "145054524": { "title": "...", "artists": [{ "name": "..." }] } },
//     "tracksStorages": [{
//       "urlTemplate": "raw.githubusercontent.com/<owner>/<repo>/.../tracks/%%",   // scheme is optional, https is assumed
//       "trackIds": [ 136272297, { "id": 138629224, "durationMs": 134034 } ]
//     }]
//   }]
// }
//
// These ids mean nothing on VK. The list is therefore reduced to "candidates" (id, audio url, duration and whatever
// names it states) and matched by name later, see names.js.

// Real Yandex ids have up to ~9 digits; the community list also invents ids like 600000001000000 for tracks that Yandex never had.
const YANDEX_ID = /^\d{1,18}$/

export function isYandexList(json) {
    return json !== null && typeof json === 'object' && Array.isArray(json.sources) && json.sources.some(s => s && Array.isArray(s.tracksStorages))
}

const withScheme = template => (/^[a-z][a-z0-9+.-]*:/i.test(template) ? template : `https://${template}`)

/**
 * @returns {{candidates: Array<{id:string, url:string, durationSec?:number, title?:string, artists?:string[], cover?:string, album?:string}>, stats: {sources:number, skippedSources:number, tracks:number, rejected:number}}}
 */
export function compileYandexList(json) {
    const byId = new Map()
    const stats = { sources: 0, skippedSources: 0, tracks: 0, rejected: 0 }
    if (!isYandexList(json)) throw new Error('Это не список в формате FckCensor')

    // Names may be stated in one source while the audio is declared in another, so metadata is gathered across all sources first.
    const meta = {}
    for (const source of json.sources) {
        if (source && typeof source.tracks === 'object' && source.tracks !== null) {
            for (const [id, m] of Object.entries(source.tracks)) if (!(id in meta)) meta[id] = m
        }
    }

    // The list also names albums and says which tracks they hold: that gives the album title without asking Yandex.
    const albumOf = new Map()
    for (const source of json.sources) {
        if (!source || typeof source.albums !== 'object' || source.albums === null) continue
        for (const album of Object.values(source.albums)) {
            const title = album && typeof album.title === 'string' ? cleanText(album.title) : ''
            if (!title || title.length > LIMITS.text || !Array.isArray(album.volumes)) continue
            for (const volume of album.volumes) for (const t of Array.isArray(volume) ? volume : []) if (t && t.id !== undefined && !albumOf.has(String(t.id))) albumOf.set(String(t.id), title)
        }
    }

    for (const source of json.sources) {
        if (source === null || typeof source !== 'object') continue
        stats.sources++
        for (const storage of Array.isArray(source.tracksStorages) ? source.tracksStorages : []) {
            const template = storage && typeof storage.urlTemplate === 'string' ? storage.urlTemplate : null
            if (!template || !template.includes('%%') || !Array.isArray(storage.trackIds)) continue
            for (const raw of storage.trackIds) {
                if (byId.size >= LIMITS.maxEntries) break
                const obj = raw !== null && typeof raw === 'object' ? raw : { id: raw }
                const id = String(obj.id ?? '')
                if (!YANDEX_ID.test(id)) {
                    stats.rejected++
                    continue
                }
                const url = safeUrl(withScheme(template).split('%%').join(encodeURIComponent(id)))
                if (!url) {
                    stats.rejected++
                    continue
                }
                if (byId.has(id)) continue // the first source wins
                const candidate = { id, url }
                const ms = Number.isFinite(obj.durationMs) ? obj.durationMs : meta[id]?.durationMs
                if (Number.isFinite(ms) && ms > 0 && ms <= LIMITS.maxDuration * 1000) candidate.durationSec = Math.round(ms / 1000)
                const m = meta[id]
                if (m && typeof m === 'object') {
                    if (typeof m.title === 'string') {
                        const title = cleanText(m.title)
                        if (title && title.length <= LIMITS.text) candidate.title = title
                    }
                    if (typeof m.coverUri === 'string' && m.coverUri.length <= 400) candidate.cover = m.coverUri
                    if (Array.isArray(m.artists)) {
                        const artists = m.artists
                            .map(a => (a && typeof a.name === 'string' ? cleanText(a.name) : ''))
                            .filter(a => a && a.length <= LIMITS.text)
                            .slice(0, 16)
                        if (artists.length) candidate.artists = artists
                    }
                }
                if (albumOf.has(id)) candidate.album = albumOf.get(id)
                byId.set(id, candidate)
            }
        }
    }
    // Tracks the list only RENAMES (no audio file): Yandex shows them masked («ты у*****сь головой»), and so does VK. They give the real title back.
    for (const [id, m] of Object.entries(meta)) {
        if (byId.size >= LIMITS.maxEntries) break
        if (byId.has(id) || !YANDEX_ID.test(id) || m === null || typeof m !== 'object' || typeof m.title !== 'string') continue
        const title = cleanText(m.title)
        if (!title || title.length > LIMITS.text) continue
        const candidate = { id, url: '', titleOnly: true, title }
        if (Array.isArray(m.artists)) {
            const artists = m.artists
                .map(a => (a && typeof a.name === 'string' ? cleanText(a.name) : ''))
                .filter(a => a && a.length <= LIMITS.text)
                .slice(0, 16)
            if (artists.length) candidate.artists = artists
        }
        byId.set(id, candidate)
    }
    stats.tracks = byId.size
    return { candidates: [...byId.values()], stats }
}
