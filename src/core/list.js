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

/** Lyrics files are read from GitHub only (the same place the list itself lives on): an address of any other host in a list is ignored. */
const LYRICS_HOST = 'raw.githubusercontent.com'

export function lyricsAddress(meta) {
    const raw = meta && typeof meta === 'object' && meta.__fckCensor && typeof meta.__fckCensor.lyrics === 'string' ? meta.__fckCensor.lyrics : ''
    if (!raw || raw.length > 300) return ''
    const url = safeUrl(withScheme(raw))
    try {
        return url && new URL(url).hostname === LYRICS_HOST ? url : ''
    } catch {
        return ''
    }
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

    // The list also names albums (with artists, covers, release dates, types) and says which tracks they hold: that gives release metadata without asking Yandex.
    const albumOf = new Map()
    for (const source of json.sources) {
        if (!source || typeof source.albums !== 'object' || source.albums === null) continue
        for (const album of Object.values(source.albums)) {
            if (!album || typeof album !== 'object' || !Array.isArray(album.volumes)) continue
            const rawTitle = typeof album.title === 'string' ? cleanText(album.title) : ''
            const title = rawTitle && rawTitle.length <= LIMITS.text ? rawTitle : ''
            const artists = Array.isArray(album.artists)
                ? album.artists
                    .map(a => (a && typeof a.name === 'string' ? cleanText(a.name) : ''))
                    .filter(a => a && a.length <= LIMITS.text)
                    .slice(0, 16)
                : []
            const cover = typeof album.coverUri === 'string' && album.coverUri.length <= 400 ? album.coverUri : ''
            const date = typeof album.releaseDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(album.releaseDate) ? album.releaseDate.slice(0, 10) : ''
            const year = date ? Number(date.slice(0, 4)) : Number.isInteger(album.year) && album.year > 1900 && album.year < 2200 ? album.year : 0
            const type = album.type === 'single' || album.type === 'compilation' ? album.type : ''
            const volumeTracks = album.volumes.flatMap(v => (Array.isArray(v) ? v : [])).filter(t => t && t.id !== undefined)
            const trackCount = volumeTracks.length
            if (!title && !artists.length && !cover && !year && !date && !type) continue
            for (const t of volumeTracks) {
                const tid = String(t.id)
                const prev = albumOf.get(tid) || {}
                albumOf.set(tid, {
                    title: prev.title || title,
                    artists: prev.artists?.length ? prev.artists : artists,
                    cover: prev.cover || cover,
                    year: prev.year || year,
                    date: prev.date || date,
                    type: prev.type || type,
                    trackCount: prev.trackCount || trackCount,
                })
            }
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
                const alInfo = albumOf.get(id)
                if (alInfo) {
                    if (alInfo.title) candidate.album = alInfo.title
                    if (alInfo.artists?.length) candidate.albumArtists = alInfo.artists
                    if (!candidate.cover && alInfo.cover) candidate.cover = alInfo.cover
                    if (alInfo.year) candidate.year = alInfo.year
                    if (alInfo.date) candidate.date = alInfo.date
                    if (alInfo.type) candidate.albumType = alInfo.type
                    if (alInfo.trackCount > 0) candidate.trackCount = alInfo.trackCount
                }
                const ly = lyricsAddress(m)
                if (ly) candidate.ly = ly
                byId.set(id, candidate)
            }
        }
    }
    // Tracks the list only RENAMES (no audio file): Yandex shows them masked («ты у*****сь головой»), and so does VK. They give the real title back.
    // The same goes for tracks that only have a lyrics file: they are needed to give the lyrics back.
    for (const [id, m] of Object.entries(meta)) {
        if (byId.size >= LIMITS.maxEntries) break
        if (byId.has(id) || !YANDEX_ID.test(id) || m === null || typeof m !== 'object') continue
        const title = typeof m.title === 'string' ? cleanText(m.title) : ''
        const ly = lyricsAddress(m)
        if ((!title || title.length > LIMITS.text) && !ly) continue
        const candidate = { id, url: '', titleOnly: true }
        if (title && title.length <= LIMITS.text) candidate.title = title
        if (ly) candidate.ly = ly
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

/**
 * Compile owner-maintained `byName` entries from `list/extra.json` into name-index candidates
 * (matching across all VK IDs, e.g. artist page, «My Music», playlists).
 * @returns {{candidates: object[], rejected: number}}
 */
export function compileExtraNames(json, { extVersion = '0.0.0' } = {}) {
    const candidates = []
    let rejected = 0
    if (json === null || typeof json !== 'object' || Array.isArray(json)) return { candidates, rejected }
    if (json.schema !== undefined && json.schema !== 1) return { candidates, rejected }
    const sources = Array.isArray(json.sources) ? json.sources : [json]
    const cleanArtistList = value => {
        const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,;]/) : []
        return raw
            .map(a => (typeof a === 'string' ? cleanText(a) : ''))
            .filter(a => a && a.length <= LIMITS.text)
            .slice(0, 16)
    }
    for (const source of sources) {
        if (source === null || typeof source !== 'object' || Array.isArray(source)) continue
        if (typeof source.minVersion === 'string' && compareVersions(extVersion, source.minVersion) < 0) continue
        if (!Array.isArray(source.byName)) continue
        for (const raw of source.byName) {
            if (candidates.length >= LIMITS.maxEntries) break
            if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
                rejected++
                continue
            }
            const title = typeof raw.title === 'string' ? cleanText(raw.title) : ''
            const artists = cleanArtistList(raw.artists ?? raw.artist)
            const titleOnly = raw.titleOnly === true
            const url = titleOnly ? '' : safeUrl(raw.url)
            if (!title || title.length > LIMITS.text || !artists.length || (!titleOnly && !url)) {
                rejected++
                continue
            }
            const candidate = { id: `extra_${candidates.length}`, url: url || '', title, artists }
            if (titleOnly) candidate.titleOnly = true
            if (Number.isFinite(raw.durationSec) && raw.durationSec > 0 && raw.durationSec <= LIMITS.maxDuration) {
                candidate.durationSec = Math.round(raw.durationSec)
            }
            if (typeof raw.album === 'string') {
                const album = cleanText(raw.album)
                if (album && album.length <= LIMITS.text) candidate.album = album
            }
            const albumArtists = cleanArtistList(raw.albumArtists)
            if (albumArtists.length) candidate.albumArtists = albumArtists
            if (typeof raw.cover === 'string' && raw.cover.length <= 400) {
                const cover = safeUrl(raw.cover)
                if (cover) candidate.cover = cover
            }
            if (Number.isInteger(raw.year) && raw.year > 1900 && raw.year < 2200) candidate.year = raw.year
            if (typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw.date)) candidate.date = raw.date.slice(0, 10)
            if (raw.albumType === 'single' || raw.albumType === 'compilation') candidate.albumType = raw.albumType
            if (typeof raw.lyrics === 'string' && raw.lyrics.length <= 300) {
                const ly = safeUrl(raw.lyrics)
                try {
                    if (ly && new URL(ly).hostname === LYRICS_HOST) candidate.ly = ly
                } catch {
                    /* ignore invalid lyrics URL */
                }
            }
            candidates.push(candidate)
        }
    }
    return { candidates, rejected }
}

/**
 * Merge remote `list/extra.json` (fetched from GitHub) with the bundled copy shipped in the extension.
 * Remote entries take priority when present, while bundled entries guarantee local/offline builds immediately
 * include newly added tracks or metadata (such as release years) before a GitHub push.
 */
export function mergeExtraLists(remoteJson, bundledJson) {
    const remote = remoteJson && typeof remoteJson === 'object' && !Array.isArray(remoteJson) ? remoteJson : null
    const bundled = bundledJson && typeof bundledJson === 'object' && !Array.isArray(bundledJson) ? bundledJson : null
    if (!remote) return bundled || { schema: 1, tracks: {}, byName: [] }
    if (!bundled) return remote
    const tracks = {
        ...(bundled.tracks && typeof bundled.tracks === 'object' ? bundled.tracks : {}),
        ...(remote.tracks && typeof remote.tracks === 'object' ? remote.tracks : {}),
    }
    const keyOf = item => {
        if (!item || typeof item !== 'object') return ''
        const t = typeof item.title === 'string' ? item.title.normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() : ''
        const aList = Array.isArray(item.artists) ? item.artists : typeof item.artist === 'string' ? [item.artist] : []
        const a = typeof aList[0] === 'string' ? aList[0].normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() : ''
        return t && a ? `${t}\u0000${a}` : ''
    }
    const remoteByName = Array.isArray(remote.byName) ? remote.byName : []
    const bundledByName = Array.isArray(bundled.byName) ? bundled.byName : []
    const bundledMap = new Map()
    for (const item of bundledByName) {
        const k = keyOf(item)
        if (k && !bundledMap.has(k)) bundledMap.set(k, item)
    }
    const mergedByName = []
    const seen = new Set()
    for (const item of remoteByName) {
        const k = keyOf(item)
        if (k) {
            seen.add(k)
            const local = bundledMap.get(k)
            mergedByName.push(local ? { ...local, ...item } : item)
        } else {
            mergedByName.push(item)
        }
    }
    for (const item of bundledByName) {
        const k = keyOf(item)
        if (!k || !seen.has(k)) mergedByName.push(item)
    }
    return { ...bundled, ...remote, schema: 1, tracks, byName: mergedByName }
}

/**
 * Merge two compiled Yandex-id candidate lists.
 * Curated secondary audio (`Hazzz895/FckCensorData`) takes priority over primary (`fcensor-data`) on overlapping IDs
 * because primary contains some censored uploads; primary lyrics/covers/album metadata and exclusive tracks are preserved.
 * Missing secondary tracks are appended; differing durations (>6s) are kept in `altDurationSec`.
 * @returns {{candidates: object[], added: number, enriched: number}}
 */
export function mergeYandexCandidates(primary, secondary) {
    const byId = new Map()
    for (const c of Array.isArray(primary) ? primary : []) {
        if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.id) continue
        byId.set(c.id, { ...c })
    }
    let added = 0
    let enriched = 0
    const strFields = ['title', 'cover', 'album', 'albumType', 'date', 'ly']
    const numFields = ['year', 'trackCount', 'durationSec']
    const arrFields = ['artists', 'albumArtists']
    for (const s of Array.isArray(secondary) ? secondary : []) {
        if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !s.id) continue
        const cur = byId.get(s.id)
        if (!cur) {
            byId.set(s.id, { ...s })
            added++
            continue
        }
        let changed = false
        if (!s.titleOnly && s.url) {
            const prevDur = cur.durationSec || 0
            if (cur.url !== s.url || cur.titleOnly) {
                cur.url = s.url
                delete cur.titleOnly
                changed = true
            }
            if (s.durationSec > 0) {
                if (prevDur > 0 && Math.abs(prevDur - s.durationSec) > 6 && !cur.altDurationSec) {
                    cur.altDurationSec = prevDur
                }
                if (cur.durationSec !== s.durationSec) {
                    cur.durationSec = s.durationSec
                    changed = true
                }
            }
        }
        for (const k of strFields) {
            if (!cur[k] && typeof s[k] === 'string' && s[k]) {
                cur[k] = s[k]
                changed = true
            }
        }
        for (const k of numFields) {
            if (!(cur[k] > 0) && s[k] > 0) {
                cur[k] = s[k]
                changed = true
            }
        }
        for (const k of arrFields) {
            if ((!Array.isArray(cur[k]) || !cur[k].length) && Array.isArray(s[k]) && s[k].length) {
                cur[k] = [...s[k]]
                changed = true
            }
        }
        if (cur.durationSec > 0 && s.durationSec > 0 && Math.abs(cur.durationSec - s.durationSec) > 6 && !cur.altDurationSec) {
            cur.altDurationSec = s.durationSec
            changed = true
        }
        if (changed) enriched++
    }
    return { candidates: [...byId.values()], added, enriched }
}
