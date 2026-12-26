// Tracks that VK does not list at all (taken down and removed completely) but that the replacement list knows:
// they are added to the answers that list an artist's tracks, like the original addon adds them to the artist page.
//
// An added track is an ordinary VK audio object with an id from a reserved range, so it can never collide with a real
// one, and with its own address in `url` and in a single `mp3` stream (the new player plays streams, not `url`).
// If the player asks VK for such a track by id (audio.getById), the answer is completed from the registry kept here.

import { marked } from './mark.js'
import { normArtist, normTitle } from './names.js'
import { coverObject } from './audio-item.js'

export const SYNTH_OWNER = -1999999999
const SYNTH_BASE = 900_000_000
const SYNTH_RE = /-1999999999_(\d{9})/g

const MAX_INSERT = 60
const MAX_INSERT_CATALOG = 40
const MIN_FULL_LIST = 12 // shorter lists of ids are teasers ("popular" on the main page), not the list of all tracks

/** Stable small number from an address, so the same track has the same id on every load. */
function hash(text) {
    let h = 0x811c9dc5
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i)
        h = Math.imul(h, 0x01000193)
    }
    return (h >>> 0) % 99_999_999
}

export const synthKey = id => `${SYNTH_OWNER}_${id}`

/** An id in the reserved range, the same for the same text on every load. */
export const synthId = text => SYNTH_BASE + hash(text)

/** Does this text (a request body or a query string) mention one of the added tracks or virtual artist? */
export const mentionsSynthetic = text => typeof text === 'string' && (text.includes('1999999999') || text.includes('fck_artist_'))

/** Convert a string, URLSearchParams, or FormData body to a form-encoded string. Never throws. */
export function bodyToString(body) {
    if (typeof body === 'string') return body
    if (!body) return ''
    try {
        const tag = Object.prototype.toString.call(body)
        if (tag === '[object URLSearchParams]') return body.toString()
        if ((typeof FormData === 'function' && body instanceof FormData) || tag === '[object FormData]') {
            const p = new URLSearchParams()
            for (const [k, v] of body.entries()) if (typeof v === 'string') p.append(k, v)
            return p.toString()
        }
    } catch {
        /* not readable */
    }
    return ''
}

/** `{ name: value }` of a form-encoded body or of the query string of an address. Never throws. */
export function requestParams(href, body) {
    const out = {}
    const add = text => {
        try {
            for (const [k, v] of new URLSearchParams(text)) if (!(k in out)) out[k] = v
        } catch {
            /* not a form */
        }
    }
    const text = bodyToString(body)
    if (text) add(text)
    const q = typeof href === 'string' ? href.indexOf('?') : -1
    if (q !== -1) add(href.slice(q + 1))
    return out
}

/** One added track as VK's own audio object. `artistRef` = a `main_artists` entry copied from a real track of that artist, or null. */
export function buildTrack(entry, artistRef, now = Date.now(), albumInfo = null) {
    const id = synthId(entry.url)
    const artist = entry.artists.join(', ')
    const cover = entry.cover || albumInfo?.cover || ''
    const albumId = albumInfo?.id ?? synthId(`album:${normArtist(entry.artists?.[0] || '')}|${normTitle(entry.album || entry.title)}`)
    const albumTitle = albumInfo?.title || entry.album || entry.title
    const albumAccessKey = albumInfo?.access_key || 'fck'
    return {
        artist,
        id,
        owner_id: SYNTH_OWNER,
        title: entry.title,
        duration: entry.durationSec > 0 ? entry.durationSec : 0,
        access_key: '',
        is_explicit: false,
        is_focus_track: false,
        is_licensed: true,
        track_code: '',
        url: entry.url,
        audio_streams: [{ type: 'mp3', url: entry.url, fallback_url: entry.url }],
        date: Math.floor(now / 1000),
        has_lyrics: true,
        like: false,
        track_id: id,
        ads: { content_id: `${SYNTH_OWNER}_${id}`, duration: String(entry.durationSec > 0 ? entry.durationSec : 0), account_age_type: '3', puid22: '1' },
        short_videos_allowed: true,
        stories_allowed: true,
        release_audio_id: `${SYNTH_OWNER}_${id}`,
        file_id: '',
        main_artists: artistRef ? [artistRef] : [],
        is_official: true,
        main_color: '',
        permissions: { edit: false },
        album: {
            id: albumId,
            owner_id: SYNTH_OWNER,
            title: albumTitle,
            access_key: albumAccessKey,
            main_color: '',
            ...(cover ? { thumb: coverObject(cover) } : {}),
        },
        ...(cover ? { thumb: coverObject(cover) } : {}),
    }
}

/** Whose page is this: the artist named most often among the real tracks. Returns { name (normalised), ref } or null. */
export function dominantArtist(items) {
    const counts = new Map()
    const refs = new Map()
    for (const it of items) {
        if (!it || typeof it !== 'object' || it.owner_id === SYNTH_OWNER) continue
        const list = Array.isArray(it.main_artists) && it.main_artists.length ? it.main_artists.filter(a => a && typeof a.name === 'string') : []
        const who = list.length ? list : typeof it.artist === 'string' ? [{ name: it.artist }] : []
        for (const a of who) {
            const n = normArtist(a.name)
            if (!n) continue
            counts.set(n, (counts.get(n) || 0) + 1)
            if (!refs.has(n) && a.id !== undefined) refs.set(n, a)
        }
    }
    let best = ''
    let bestCount = 0
    for (const [n, c] of counts) if (c > bestCount) [best, bestCount] = [n, c]
    return best ? { name: best, ref: refs.get(best) || null } : null
}

/** Does this track belong to `artistName` (primary artist or album owner), rather than being a guest feature? */
export function isOwnTrack(entry, artistName) {
    const primary = entry.primaryArtist || normArtist(entry.artists?.[0])
    if (primary === artistName) return true
    return Array.isArray(entry.albumArtists) && entry.albumArtists.includes(artistName)
}

const HAS_CYRILLIC = /[а-яё]/i

/** Detect obvious namesake collisions (e.g. German/Danish «Face» vs Russian «FACE»). */
export function looksLikeWrongArtist(vkTitles, listEntries) {
    const realVk = (Array.isArray(vkTitles) ? vkTitles : []).filter(t => typeof t === 'string' && t.trim())
    const vkNorms = new Set(realVk.map(normTitle).filter(Boolean))
    if (vkNorms.size < 4) return false
    const listRaw = []
    const listNorms = new Set()
    for (const e of Array.isArray(listEntries) ? listEntries : []) {
        if (!e || typeof e !== 'object') continue
        if (typeof e.title === 'string' && e.title.trim()) {
            listRaw.push(e.title)
            const nt = e.norm || normTitle(e.title)
            if (nt) listNorms.add(nt)
        }
        if (typeof e.album === 'string' && e.album.trim()) {
            const na = normTitle(e.album)
            if (na) listNorms.add(na)
        }
    }
    if (listNorms.size < 3) return false
    for (const n of vkNorms) if (listNorms.has(n)) return false
    const vkCyr = realVk.filter(t => HAS_CYRILLIC.test(t)).length / realVk.length
    const listCyr = listRaw.length ? listRaw.filter(t => HAS_CYRILLIC.test(t)).length / listRaw.length : 0
    if (listCyr >= 0.4 && vkCyr === 0) return true
    if (listCyr === 0 && vkCyr >= 0.6) return true
    return false
}

/** The list's tracks of an artist that none of `shown` (VK objects) has by title; at most `limit`, as new objects, not yet registered. */
function missingTracks(names, artist, shown, limit, mark = false, saved = null) {
    const present = new Set(shown.map(it => normTitle(it && it.title)))
    const out = []
    const known = names.forArtist(artist.name).filter(entry => isOwnTrack(entry, artist.name))
    for (const entry of known) {
        if (out.length >= limit) break
        if (present.has(entry.norm) || present.has(normTitle(entry.title))) continue
        const track = buildTrack(entry, artist.ref)
        if (mark) track.title = marked(track.title)
        if (saved?.has(track.id)) track.like = true
        if (out.some(t => t.id === track.id)) continue
        present.add(entry.norm) // two files with one title: show one
        out.push(track)
    }
    return { tracks: out, known: known.length }
}

/**
 * `audio.getAudiosByArtist`-style answer: { response: { count, items: [audio objects] } }.
 * Adds the list's tracks of that artist that VK does not show (compared by title). Only for the first page.
 * @param {{reason?:string}} [info] filled with why nothing was added
 * @returns {number} how many tracks were added
 */
export function insertIntoArtistList(root, names, registry, request = {}, info = {}) {
    const response = root && typeof root === 'object' ? root.response : null
    const items = response && Array.isArray(response.items) ? response.items : null
    if (!items || !items.length || !names || typeof names.forArtist !== 'function') return (info.reason = 'нет items'), 0
    if (Number(request.offset) > 0) return (info.reason = 'не первая страница'), 0
    const artist = dominantArtist(items)
    if (!artist) return (info.reason = 'артист не определён'), 0
    const ownEntries = names.forArtist(artist.name).filter(entry => isOwnTrack(entry, artist.name))
    const vkTitles = items.filter(it => it && it.owner_id !== SYNTH_OWNER).map(it => it.title)
    if (looksLikeWrongArtist(vkTitles, ownEntries)) return (info.reason = `чужой тёзка «${artist.name}»`), 0
    const { tracks, known } = missingTracks(names, artist, items, MAX_INSERT, info.mark === true, info.saved)
    if (!tracks.length) return (info.reason = `в списке треков артиста «${artist.name}»: ${known}, все уже есть в ВК`), 0
    for (const t of tracks) {
        items.push(t)
        registry.set(synthKey(t.id), t)
    }
    if (typeof response.count === 'number') response.count += tracks.length
    return tracks.length
}

/**
 * Catalog answer of an artist page: { response: { catalog: { sections: [{ blocks: [{ audios_ids: [...] }] }] }, audios: [objects] } }.
 * The tracks are objects in `audios`; blocks refer to them by id strings. The way those strings are written is learned from the
 * answer itself (`owner_id_id` or `owner_id_id_access_key`); when it cannot be recognised, nothing is changed.
 * Only the longest list of ids is extended, and only when it is a full list (the short "popular" block of the main page is left alone).
 */
export function insertIntoCatalog(root, names, registry, request = {}, info = {}) {
    const response = root && typeof root === 'object' ? root.response : null
    if (!response || typeof response !== 'object' || !names || typeof names.forArtist !== 'function') return (info.reason = 'нет response'), 0
    const audios = Array.isArray(response.audios) ? response.audios : null
    const sections = response.catalog && Array.isArray(response.catalog.sections) ? response.catalog.sections : []
    const blocks = sections.flatMap(s => (s && Array.isArray(s.blocks) ? s.blocks : []))
    const lists = blocks.filter(b => b && typeof b === 'object' && Array.isArray(b.audios_ids) && b.audios_ids.length && b.audios_ids.every(x => typeof x === 'string'))
    if (!audios) return (info.reason = 'нет audios'), 0
    if (!lists.length) return (info.reason = 'нет блоков с audios_ids'), 0
    if (request.start_from) return (info.reason = 'не первая страница'), 0
    const target = lists.reduce((a, b) => (b.audios_ids.length > a.audios_ids.length ? b : a))
    if (target.audios_ids.length < MIN_FULL_LIST) return (info.reason = `самый длинный список ${target.audios_ids.length} < ${MIN_FULL_LIST}`), 0

    // how are the ids written?
    const byKey = new Map()
    for (const o of audios) if (o && typeof o === 'object') byKey.set(`${o.owner_id}_${o.id}`, o)
    let format = ''
    for (const s of target.audios_ids.slice(0, 8)) {
        const parts = s.split('_')
        const o = parts.length >= 2 ? byKey.get(`${parts[0]}_${parts[1]}`) : null
        if (!o) continue
        if (parts.length === 2) format = '2'
        else if (parts.length === 3 && parts[2] === String(o.access_key)) format = '3'
        else return (info.reason = 'формат id не распознан'), 0
        break
    }
    if (!format) return (info.reason = 'формат id не распознан'), 0

    const artist = dominantArtist(audios)
    if (!artist) return (info.reason = 'артист не определён'), 0
    const ownEntries = names.forArtist(artist.name).filter(entry => isOwnTrack(entry, artist.name))
    const playlists = Array.isArray(response.playlists) ? response.playlists : []
    const vkTitles = [...audios, ...playlists].filter(it => it && it.owner_id !== SYNTH_OWNER).map(it => it.title)
    if (looksLikeWrongArtist(vkTitles, ownEntries)) return (info.reason = `чужой тёзка «${artist.name}»`), 0
    const { tracks, known } = missingTracks(names, artist, audios, MAX_INSERT_CATALOG, info.mark === true, info.saved)
    if (!tracks.length) return (info.reason = `в списке треков артиста «${artist.name}»: ${known}, все уже есть в ВК`), 0
    for (const t of tracks) {
        if (format === '3') t.access_key = 'fck'
        audios.push(t)
        target.audios_ids.push(format === '3' ? `${t.owner_id}_${t.id}_${t.access_key}` : `${t.owner_id}_${t.id}`)
        registry.set(synthKey(t.id), t)
    }
    return tracks.length
}

/**
 * The answer of `audio.getById` for a request that asks for added tracks: VK cannot know them, so its answer
 * (usually an error or an empty list) is completed with the registry's objects.
 * @returns {string|null} the new body, or null when nothing applies
 */
export function completeGetById(text, request, registry) {
    if (!registry.size) return null
    const asked = Object.values(request).join(',')
    const wanted = []
    for (const m of asked.matchAll(SYNTH_RE)) {
        const track = registry.get(`${SYNTH_OWNER}_${Number(m[1])}`)
        if (track) wanted.push(track)
    }
    if (!wanted.length) return null
    let body
    try {
        body = JSON.parse(text)
    } catch {
        body = null
    }
    const list = body && Array.isArray(body.response) ? body.response.filter(x => x && !(x.owner_id === SYNTH_OWNER)) : []
    return JSON.stringify({ response: [...list, ...wanted] })
}
