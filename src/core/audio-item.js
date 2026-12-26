// Adapter for VK's audio item format.
//
// Historically (2019-2023) VK's web client represents a track as a positional array:
//   [id, ownerId, url, title, performer, duration, albumId, ..., flags, ..., coverUrls(14), ..., subtitle(16), ...]
// either in JSON payloads of /al_audio.php or in the `data-audio` attribute of `.audio_row` elements.
//
// VK does not document this and can change it at any time, so:
//  * items are DETECTED by shape, not by where they sit in the payload;
//  * all positions are configurable (settings -> adapter.index);
//  * a slot is only overwritten when it already holds a value of the same type.

import { trackKey } from './ids.js'
import { unmarked } from './mark.js'

export const DEFAULT_INDEX = Object.freeze({ id: 0, owner: 1, url: 2, title: 3, artist: 4, duration: 5, covers: 14, subtitle: 16 })

const INT_LIKE = /^-?\d{1,20}$/
const URL_LIKE = /^(?:https?:|blob:|\/\/)|audio_api_unavailable/

const intLike = v => (typeof v === 'number' ? Number.isInteger(v) : typeof v === 'string' && INT_LIKE.test(v))
const numLike = v => (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v !== '' && Number.isFinite(Number(v)))

/** Does this value look like a positional VK audio item? */
export function isAudioItem(a, ix = DEFAULT_INDEX) {
    if (!Array.isArray(a) || a.length < 6) return false
    const url = a[ix.url]
    return (
        intLike(a[ix.id]) &&
        intLike(a[ix.owner]) &&
        typeof url === 'string' &&
        (url === '' || URL_LIKE.test(url)) &&
        typeof a[ix.title] === 'string' &&
        typeof a[ix.artist] === 'string' &&
        numLike(a[ix.duration])
    )
}

export function itemKey(a, ix = DEFAULT_INDEX) {
    return trackKey(a[ix.owner], a[ix.id])
}

const HLS_ADDRESS = /\.m3u8(?:[?#"']|$)/i
const STREAM_JSON = /"(?:audio_streams|fallback_url|streams)"\s*:/i

/** Slots (other than url / title / artist) that hold a playlist/stream address, in any spelling (absolute, protocol-relative, relative, or JSON streams). */
export function playlistSlotIndexes(a, ix = DEFAULT_INDEX) {
    const out = []
    for (let i = 0; i < a.length; i++) {
        if (i === ix.url || i === ix.title || i === ix.artist) continue
        const v = a[i]
        if (typeof v === 'string' && (HLS_ADDRESS.test(v) || STREAM_JSON.test(v))) out.push(i)
        else if (v !== null && typeof v === 'object' && Array.isArray(v.audio_streams)) out.push(i)
    }
    return out
}

/**
 * The positional track from `al_audio.php?act=reload_audios` carries TWO addresses: the encoded one in the url slot and a separate
 * `.m3u8` address in another slot (slot 12). The player prefers the playlist, so replacing only the url slot kept playing VK's own
 * (censored) version. The replacement is a plain audio file: the playlist slots are emptied so that the player falls back to it.
 */
export function playlistSlots(a, ix = DEFAULT_INDEX) {
    return playlistSlotIndexes(a, ix).length
}

/**
 * Apply a page-ready patch to a positional item in place.
 * Patch fields: title, artist, subtitle, covers (string[]), url, durationSec.
 * @returns {number} how many slots changed
 */
export function patchItem(a, p, ix = DEFAULT_INDEX) {
    let n = 0
    const set = (i, v) => {
        if (a[i] !== v) {
            a[i] = v
            n++
        }
    }
    if (p.title !== undefined) set(ix.title, p.title)
    if (p.artist !== undefined) set(ix.artist, p.artist)
    if (p.url !== undefined) {
        set(ix.url, p.url)
        if (!HLS_ADDRESS.test(p.url)) for (const i of playlistSlotIndexes(a, ix)) set(i, '')
    }
    if (p.durationSec !== undefined) set(ix.duration, typeof a[ix.duration] === 'string' ? String(p.durationSec) : p.durationSec)
    if (p.subtitle !== undefined && typeof a[ix.subtitle] === 'string') set(ix.subtitle, p.subtitle)
    if (p.covers !== undefined && typeof a[ix.covers] === 'string') set(ix.covers, p.covers.length === 1 ? `${p.covers[0]},${p.covers[0]}` : p.covers.join(','))
    else if (p.coverIfMissing && typeof a[ix.covers] === 'string' && !/^(?:https?:)?\/\//i.test(a[ix.covers])) set(ix.covers, `${p.coverIfMissing},${p.coverIfMissing}`)
    return n
}

// ---- object form (the shape of VK's API methods: { owner_id, id, artist, title, duration, url }) ----

export function isAudioObject(o) {
    return (
        o !== null &&
        typeof o === 'object' &&
        !Array.isArray(o) &&
        intLike(o.id) &&
        intLike(o.owner_id) &&
        typeof o.title === 'string' &&
        typeof o.artist === 'string' &&
        (o.url === undefined || typeof o.url === 'string')
    )
}

export function objectKey(o) {
    return trackKey(o.owner_id, o.id)
}

// Fields VK uses to mark a track as taken down by the right holder (the greyed-out, blurred rows that answer "Аудиозапись недоступна").
// The exact names are not documented; these are the plausible ones. Removing a field that is not there does nothing.
const RESTRICTION_KEY = /^(?:content_restricted|restriction|restrictions|restricted|is_restricted|is_blocked|blocked|is_unavailable|unavailable|claimed|is_claimed|geo_restricted|legal_restricted)$/i

/** A track VK serves without a playable address, or flagged as restricted. */
export function looksRestricted(o) {
    if (o.url === '' || o.url === undefined || o.url === null) return true
    return Object.keys(o).some(k => RESTRICTION_KEY.test(k) && o[k])
}

const isPlaylistUrl = v => typeof v === 'string' && /\.m3u8(?:[?#]|$)/i.test(v)
const isPlaylistStream = x => x !== null && typeof x === 'object' && Object.values(x).some(v => isPlaylistUrl(v) || (typeof v === 'string' && /^(?:hls|m3u8)$/i.test(v)))

function coverId(url) {
    let h = 0x811c9dc5
    const s = String(url || '')
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i)
        h = Math.imul(h, 0x01000193)
    }
    return `-1999999999_${900_000_000 + ((h >>> 0) % 99_999_999)}`
}

export const COVER_SIZES = [34, 68, 135, 270, 300, 600, 1200]
export const coverObject = url => ({ width: 600, height: 600, id: coverId(url), ...Object.fromEntries(COVER_SIZES.map(s => [`photo_${s}`, url])) })
const hasCoverUrl = o => {
    const has = t => t !== null && typeof t === 'object' && Object.keys(t).some(k => /^photo_/.test(k) && typeof t[k] === 'string' && /^(?:https?:)?\/\//i.test(t[k]))
    return has(o.thumb) || has(o.album?.thumb)
}

/** Give a track object a cover (both places VK reads it from). */
export function setObjectCover(o, url) {
    o.thumb = coverObject(url)
    if (o.album !== null && typeof o.album === 'object') o.album.thumb = coverObject(url)
}

export function patchObject(o, p) {
    let n = 0
    const restricted = looksRestricted(o)
    const set2 = (obj, k, v) => {
        obj[k] = v
        n++
    }
    const setCover = url => {
        setObjectCover(o, url)
        n++
    }
    const set = (k, v) => {
        if (o[k] !== v) {
            o[k] = v
            n++
        }
    }
    if (p.title !== undefined) set('title', p.title)
    if (p.artist !== undefined) set('artist', p.artist)
    if (p.url !== undefined) {
        const wasRestricted = looksRestricted(o)
        set('url', p.url)
        if (wasRestricted) {
            // A replaced track that VK had greyed out must stop looking taken down, or the player refuses it before reading any address.
            for (const k of Object.keys(o)) {
                if (RESTRICTION_KEY.test(k) && o[k]) {
                    delete o[k]
                    n++
                }
            }
            // Such tracks come without streams: give the player one to play.
            if (!Array.isArray(o.audio_streams) || o.audio_streams.length === 0) {
                o.audio_streams = [{ type: 'mp3', url: p.url, fallback_url: p.url }]
                n++
            }
        }
        // The new web player plays `audio_streams` (types seen: aac, aac_low, dash, flac, hls_range, hls_ts, mp3; each with url + fallback_url)
        // rather than `url`. The replacement is a plain audio file, so only the `mp3` stream is kept and redirected: with the other
        // types left in, the player first tried a manifest reader (dash / hls) on it, failed, and only a second press worked.
        // Without a typed mp3 stream: drop the playlist streams and redirect the rest (nothing but playlists: redirect those).
        if (Array.isArray(o.audio_streams) && !isPlaylistUrl(p.url)) {
            const objects = o.audio_streams.filter(x => x !== null && typeof x === 'object')
            const mp3 = objects.filter(x => typeof x.type === 'string' && /^mp3$/i.test(x.type))
            const nonPlaylist = o.audio_streams.filter(x => !isPlaylistStream(x))
            const streams = mp3.length ? mp3 : nonPlaylist.some(x => x !== null && typeof x === 'object') ? nonPlaylist : o.audio_streams
            if (streams.length !== o.audio_streams.length) {
                o.audio_streams = streams
                n += 1
            }
            for (const stream of o.audio_streams) {
                if (stream === null || typeof stream !== 'object') continue
                for (const k of Object.keys(stream)) {
                    if (typeof stream[k] === 'string' && /^(?:https?:)?\/\//i.test(stream[k]) && stream[k] !== p.url) {
                        stream[k] = p.url
                        n++
                    }
                }
            }
        }
    }
    if (p.durationSec !== undefined && o.duration !== undefined) set('duration', p.durationSec)
    if (Array.isArray(p.covers) && p.covers.length) {
        if (!(o.thumb && o.thumb.photo_600 === p.covers[0])) setCover(p.covers[0])
    } else if (p.coverIfMissing && (restricted || !hasCoverUrl(o)) && !(o.thumb && o.thumb.photo_600 === p.coverIfMissing)) setCover(p.coverIfMissing)
    if (p.albumTitle && o.album !== null && typeof o.album === 'object' && typeof o.album.title === 'string' && o.album.title.includes('*')) set2(o.album, 'title', p.albumTitle)
    if (p.subtitle !== undefined && typeof o.subtitle === 'string') set('subtitle', p.subtitle)
    return n
}

/** Extract normalized metadata from VK's `getAudioPlayer().getCurrentAudio()` positional tuple. */
export function currentTrackFromTuple(cur) {
    if (!Array.isArray(cur) || cur.length < 5) return null
    const id = Number(cur[0])
    const ownerId = Number(cur[1])
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(ownerId) || ownerId === 0) return null
    const key = trackKey(ownerId, id)
    if (!key) return null
    return {
        key,
        title: typeof cur[3] === 'string' ? unmarked(cur[3]).trim().slice(0, 200) : '',
        artist: typeof cur[4] === 'string' ? cur[4].trim().slice(0, 200) : '',
        durationSec: Number(cur[5]) > 0 ? Math.round(Number(cur[5])) : 0,
    }
}
