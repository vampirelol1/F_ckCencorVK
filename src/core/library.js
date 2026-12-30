// Saved deleted (synthetic) tracks for «Моя музыка» + dual-storage reconciliation (chrome.storage.local + vk.ru localStorage).
//
// Because synthetic tracks (-1999999999_9XXXXXXXX) do not exist on VK servers, clicking `+` cannot store them on VK.
// We intercept audio.add / audio.delete / audio.restore, keep the user's saved list locally in BOTH chrome.storage.local
// and vk.ru localStorage (so dragging a new unpacked folder and deleting the old extension never wipes the list), and
// prepend those tracks into the user's own «Мои треки» blocks when VK loads «Моя музыка».

import { coverObject } from './audio-item.js'
import { SYNTH_OWNER, synthId } from './insert.js'
import { safeUrl } from './list.js'
import { marked, unmarked } from './mark.js'
import { cleanText } from './text.js'

export const SAVED_STORAGE_KEY = 'saved_tracks'
export const SAVED_LS_KEY = 'fckcensor_vk_saved_v1'
export const MAX_SAVED_TRACKS = 2000
export const SYNTH_ID_MIN = 900_000_000
export const SYNTH_ID_MAX = 999_999_999

const MY_MUSIC_TITLE = /^(?:мои треки|моя музыка|мои аудиозаписи|аудиозаписи|треки|my music|my tracks|tracks)$/i
const NON_MY_MUSIC_SECTION = /плейлист|playlist|обзор|радио|обновления|рекоменд|микс|новинки|чарт|подборк|поиск|артист|альбом/i
const NON_MY_MUSIC_URL = /\/(?:playlist|album|artist|search|recoms|explore|updates)\b/i

/** True when `id` lies inside the extension's reserved synthetic track ID range. */
export function isSynthTrackId(id) {
    const n = Number(id)
    return Number.isInteger(n) && n >= SYNTH_ID_MIN && n <= SYNTH_ID_MAX
}

/** Validate and normalise one saved track record, or return null when invalid. */
export function sanitizeSavedTrack(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const id = Number(raw.id)
    if (!isSynthTrackId(id)) return null
    const url = safeUrl(raw.url)
    if (!url) return null
    const title = typeof raw.title === 'string' ? cleanText(unmarked(raw.title)).slice(0, 300) : ''
    const artist = typeof raw.artist === 'string' ? cleanText(raw.artist).slice(0, 300) : ''
    if (!title || !artist) return null
    const durationNum = Number(raw.duration)
    const duration = Number.isFinite(durationNum) && durationNum > 0 && durationNum <= 86_400 ? Math.round(durationNum) : 0
    // Reject blob:/data: cover URLs so only durable https: covers are persisted.
    const cover = typeof raw.cover === 'string' ? safeUrl(raw.cover) || '' : ''
    const album = typeof raw.album === 'string' ? cleanText(raw.album).slice(0, 300) : ''
    const main_artists = Array.isArray(raw.main_artists)
        ? raw.main_artists
              .filter(a => a && typeof a === 'object' && typeof a.name === 'string' && a.name.trim())
              .slice(0, 8)
              .map(a => {
                  const out = { id: String(a.id ?? '').slice(0, 80), name: cleanText(a.name).slice(0, 200) }
                  if (typeof a.domain === 'string' && a.domain) out.domain = a.domain.slice(0, 80)
                  return out
              })
        : []
    const addedRaw = Number(raw.addedAt)
    const addedAt = Number.isFinite(addedRaw) && addedRaw > 0 ? Math.floor(addedRaw) : Date.now()
    return { id, title, artist, duration, url, cover, album, main_artists, addedAt }
}

/** Normalise the persisted saved-tracks store ({ v: 1, updatedAt, userId, tracks }). */
export function normalizeSavedStore(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { v: 1, updatedAt: 0, userId: 0, tracks: [] }
    const list = Array.isArray(raw.tracks) ? raw.tracks : []
    const seen = new Set()
    const tracks = []
    for (const item of list) {
        if (tracks.length >= MAX_SAVED_TRACKS) break
        const clean = sanitizeSavedTrack(item)
        if (!clean || seen.has(clean.id)) continue
        seen.add(clean.id)
        tracks.push(clean)
    }
    const upd = Number(raw.updatedAt)
    const updatedAt = Number.isFinite(upd) && upd > 0 ? Math.floor(upd) : 0
    const uid = Number(raw.userId)
    const userId = Number.isInteger(uid) && uid > 0 ? uid : 0
    return { v: 1, updatedAt, userId, tracks }
}

/**
 * Reconcile chrome.storage.local (`extRaw`) and vk.ru localStorage (`lsRaw`).
 * The newer `updatedAt` always wins so deletions are never resurrected by an older backup.
 * When one store is empty (`updatedAt === 0`, e.g. fresh unpacked folder) and the other has data, the populated one wins.
 */
export function reconcileSavedStores(extRaw, lsRaw) {
    const ext = normalizeSavedStore(extRaw)
    const ls = normalizeSavedStore(lsRaw)
    if (ext.updatedAt === 0 && ls.updatedAt === 0) {
        if (ext.userId && !ls.userId) return { data: ext, writeExt: false, writeLs: true }
        if (ls.userId && !ext.userId) return { data: ls, writeExt: true, writeLs: false }
        return { data: ext, writeExt: false, writeLs: false }
    }
    if (ext.updatedAt === 0 && ls.updatedAt > 0) {
        return { data: ls, writeExt: true, writeLs: false }
    }
    if (ls.updatedAt === 0 && ext.updatedAt > 0) {
        return { data: ext, writeExt: false, writeLs: true }
    }
    if (ls.updatedAt > ext.updatedAt) {
        const merged = !ls.userId && ext.userId ? { ...ls, userId: ext.userId } : ls
        return { data: merged, writeExt: true, writeLs: merged.userId !== ls.userId }
    }
    if (ext.updatedAt > ls.updatedAt) {
        const merged = !ext.userId && ls.userId ? { ...ext, userId: ls.userId } : ext
        return { data: merged, writeExt: merged.userId !== ext.userId, writeLs: true }
    }
    if (!ext.userId && ls.userId) return { data: { ...ext, userId: ls.userId }, writeExt: true, writeLs: false }
    if (!ls.userId && ext.userId) return { data: ext, writeExt: false, writeLs: true }
    return { data: ext, writeExt: false, writeLs: false }
}

/**
 * Merge an incoming `saved-update` from the page into the persisted store.
 * A `userId`-only update (updatedAt === 0, e.g. learned before `init` arrives on F5)
 * updates `userId` without ever wiping already-saved tracks.
 */
export function applySavedUpdate(currentRaw, incomingRaw) {
    const cur = normalizeSavedStore(currentRaw)
    const inc = normalizeSavedStore(incomingRaw)
    if (inc.updatedAt === 0 && cur.updatedAt > 0) {
        if (inc.userId > 0 && inc.userId !== cur.userId) {
            return { data: normalizeSavedStore({ ...cur, userId: inc.userId }), changed: true }
        }
        return { data: cur, changed: false }
    }
    if (inc.updatedAt >= cur.updatedAt) {
        const merged = !inc.userId && cur.userId ? normalizeSavedStore({ ...inc, userId: cur.userId }) : inc
        return { data: merged, changed: true }
    }
    return { data: cur, changed: false }
}

/** Convert a VK/synthetic audio object into a durable saved record. */
export function savedRecordFromTrack(track, now = Date.now()) {
    if (!track || typeof track !== 'object') return null
    const cover =
        (typeof track.thumb?.photo_600 === 'string' && track.thumb.photo_600) ||
        (typeof track.album?.thumb?.photo_600 === 'string' && track.album.thumb.photo_600) ||
        ''
    return sanitizeSavedTrack({
        id: track.id,
        title: track.title,
        artist: track.artist,
        duration: track.duration,
        url: track.url,
        cover,
        album: typeof track.album?.title === 'string' ? track.album.title : '',
        main_artists: track.main_artists,
        addedAt: now,
    })
}

/** Build a VK audio object representing a saved track inside «Моя музыка» (or player lookup). */
export function buildSavedAudioObject(record, ownerId, { mark = false, accessKey = '', like = true } = {}) {
    const owner = Number.isInteger(Number(ownerId)) && Number(ownerId) !== 0 ? Number(ownerId) : SYNTH_OWNER
    const title = mark ? marked(record.title) : record.title
    const albumId = synthId(`saved_album:${record.id}`)
    const album = {
        id: albumId,
        owner_id: owner,
        title: record.album || record.title,
        access_key: 'fck',
        main_color: '',
        ...(record.cover ? { thumb: coverObject(record.cover) } : {}),
    }
    return {
        artist: record.artist,
        id: record.id,
        owner_id: owner,
        title,
        duration: record.duration > 0 ? record.duration : 0,
        access_key: accessKey,
        is_explicit: false,
        is_focus_track: false,
        is_licensed: true,
        track_code: '',
        url: record.url,
        audio_streams: [{ type: 'mp3', url: record.url, fallback_url: record.url }],
        date: Math.floor((record.addedAt || Date.now()) / 1000),
        has_lyrics: true,
        like: Boolean(like),
        track_id: record.id,
        ads: { content_id: `${owner}_${record.id}`, duration: String(record.duration || 0), account_age_type: '3', puid22: '1' },
        short_videos_allowed: true,
        stories_allowed: true,
        release_audio_id: `${SYNTH_OWNER}_${record.id}`,
        file_id: '',
        main_artists: Array.isArray(record.main_artists) ? record.main_artists : [],
        is_official: true,
        main_color: '',
        permissions: { edit: false },
        album,
        ...(record.cover ? { thumb: coverObject(record.cover) } : {}),
    }
}

function ownerFromBlockIds(ids, userId) {
    const counts = new Map()
    for (const s of ids) {
        if (typeof s !== 'string') continue
        const oid = Number(s.split('_')[0])
        if (!Number.isInteger(oid) || oid <= 0) continue
        if (userId > 0 && oid !== userId) continue
        counts.set(oid, (counts.get(oid) || 0) + 1)
    }
    let best = 0
    let bestCount = 0
    for (const [oid, c] of counts) {
        if (c > bestCount) {
            best = oid
            bestCount = c
        }
    }
    return best
}

function inferOwner(response, params, userId) {
    if (userId > 0) return userId
    const pOwner = Number(params?.owner_id)
    if (Number.isInteger(pOwner) && pOwner > 0) return pOwner
    if (Array.isArray(response.audios)) {
        const hit = response.audios.find(a => a && Number(a.owner_id) > 0 && !isSynthTrackId(a.id))
        if (hit) return Number(hit.owner_id)
    }
    if (Array.isArray(response.items)) {
        const hit = response.items.find(a => a && Number(a.owner_id) > 0 && !isSynthTrackId(a.id))
        if (hit) return Number(hit.owner_id)
    }
    return 0
}

/**
 * Prepend the user's saved deleted tracks into «Моя музыка» responses.
 * Supports: `audio.get`, `catalog.getAudio` / `catalog.getSection`, and `audio.getIdsBySource`.
 * Never injects into recommendation blocks, arbitrary playlists, or another user's library.
 * @returns {number} how many tracks were inserted
 */
export function insertIntoMyMusic(root, savedTracks, { userId = 0, params = {}, mark = false, onTrack, onCover, onOwner } = {}) {
    if (!root || typeof root !== 'object' || !Array.isArray(savedTracks) || !savedTracks.length) return 0
    const response = root.response
    if (!response || typeof response !== 'object') return 0

    // A. audio.get ({ response: { count, items: [...] } })
    if (Array.isArray(response.items)) {
        if (Number(params.offset) > 0) return 0
        if (params.playlist_id !== undefined && params.playlist_id !== '' && Number(params.playlist_id) !== -1) return 0
        if (params.album_id !== undefined && params.album_id !== '' && Number(params.album_id) !== -1) return 0
        if (params.audio_ids) return 0
        const pOwner = Number(params.owner_id) || 0
        if (userId > 0 && pOwner > 0 && pOwner !== userId) return 0
        const owner = inferOwner(response, params, userId)
        if (owner <= 0) return 0
        onOwner?.(owner)
        const present = new Set(response.items.map(x => (x && Number.isInteger(Number(x.id)) ? Number(x.id) : 0)))
        const toAdd = []
        for (const rec of savedTracks) {
            if (present.has(rec.id)) continue
            present.add(rec.id)
            const obj = buildSavedAudioObject(rec, owner, { mark })
            toAdd.push(obj)
            onTrack?.(obj)
            if (rec.cover) onCover?.(rec.cover)
        }
        if (!toAdd.length) return 0
        response.items.unshift(...toAdd)
        if (typeof response.count === 'number') response.count += toAdd.length
        return toAdd.length
    }

    // B. catalog.getAudio / catalog.getSection ({ response: { catalog/section, audios } })
    const sections = [
        ...(Array.isArray(response.catalog?.sections) ? response.catalog.sections : []),
        ...(response.section && typeof response.section === 'object' ? [response.section] : []),
    ]
    if (sections.length && Array.isArray(response.audios)) {
        if (params.start_from) return 0
        if (typeof params.url === 'string' && NON_MY_MUSIC_URL.test(params.url)) return 0
        const pOwner = Number(params.owner_id) || 0
        if (userId > 0 && pOwner > 0 && pOwner !== userId) return 0
        const owner = inferOwner(response, params, userId)
        if (owner <= 0) return 0
        onOwner?.(owner)

        const targetBlocks = []
        for (const sec of sections) {
            if (typeof sec?.url === 'string' && NON_MY_MUSIC_URL.test(sec.url)) continue
            const blocks = Array.isArray(sec?.blocks) ? sec.blocks : []
            const secTitle = typeof sec?.title === 'string' ? sec.title : ''
            if (secTitle && NON_MY_MUSIC_SECTION.test(secTitle)) continue
            let heading = ''
            for (const b of blocks) {
                if (!b || typeof b !== 'object') continue
                if (b.data_type === 'none' && b.layout?.name === 'separator') {
                    heading = ''
                    continue
                }
                const ownTitle = [b.title, b.layout?.title].find(t => typeof t === 'string' && t) || ''
                if (!Array.isArray(b.audios_ids)) {
                    if (ownTitle) heading = ownTitle
                    continue
                }
                if (b.data_type && b.data_type !== 'music_audios') {
                    heading = ''
                    continue
                }
                const blockLabel = (ownTitle || heading).trim()
                heading = ''
                if (blockLabel && !MY_MUSIC_TITLE.test(blockLabel)) continue
                const label = blockLabel || secTitle
                const ids = b.audios_ids
                if (ids.length > 0) {
                    const ownedCount = ids.filter(s => typeof s === 'string' && s.startsWith(`${owner}_`)).length
                    const blockOwner = Number(b.layout?.owner_id) || 0
                    const matchOwner = blockOwner === 0 || blockOwner === owner
                    if (matchOwner && ownedCount > 0 && ownedCount * 2 >= ids.length) {
                        targetBlocks.push(b)
                    } else if (matchOwner && ownerFromBlockIds(ids, owner) === owner && MY_MUSIC_TITLE.test(label) && ownedCount > 0) {
                        targetBlocks.push(b)
                    }
                } else if (Number(b.layout?.owner_id) === owner || (MY_MUSIC_TITLE.test(label) && (!b.layout?.owner_id || Number(b.layout.owner_id) === owner))) {
                    targetBlocks.push(b)
                }
            }
        }
        if (!targetBlocks.length) return 0

        const audioById = new Map()
        for (const a of response.audios) {
            if (a && Number.isInteger(Number(a.id))) audioById.set(Number(a.id), a)
        }
        let inserted = 0
        for (const b of targetBlocks) {
            const ids = b.audios_ids
            const sample = ids.find(s => typeof s === 'string' && s.startsWith(`${owner}_`))
            const format = sample && sample.split('_').length >= 3 ? '3' : '2'
            const presentIds = new Set(
                ids
                    .map(s => (typeof s === 'string' ? Number(s.split('_')[1]) : 0))
                    .filter(n => Number.isInteger(n) && n > 0),
            )
            const prependIds = []
            for (const rec of savedTracks) {
                if (presentIds.has(rec.id)) continue
                presentIds.add(rec.id)
                const accessKey = format === '3' ? 'fck' : ''
                if (!audioById.has(rec.id)) {
                    const obj = buildSavedAudioObject(rec, owner, { mark, accessKey })
                    response.audios.unshift(obj)
                    audioById.set(rec.id, obj)
                    onTrack?.(obj)
                    if (rec.cover) onCover?.(rec.cover)
                }
                prependIds.push(format === '3' ? `${owner}_${rec.id}_${accessKey}` : `${owner}_${rec.id}`)
            }
            if (prependIds.length) {
                ids.unshift(...prependIds)
                inserted += prependIds.length
            }
        }
        return inserted
    }

    // C. audio.getIdsBySource ({ response: { audios: [{ audio_id, track_code }] } })
    if (Array.isArray(response.audios) && userId > 0) {
        const src = String(params.source || '').toLowerCase()
        if (/^(?:artist|album|search|recoms|feed|wall|post|message|chat)$/i.test(src)) return 0
        const eid = String(params.entity_id || '').trim()
        if (!eid) return 0
        const parts = eid.split('_')
        const eidOwner = Number(parts[0])
        const eidPl = parts.length >= 2 && parts[1] !== '' ? Number(parts[1]) : null
        // Only the user's main library (`<userId>` or `<userId>_-1`), NEVER a specific playlist (`<userId>_<positiveId>`, e.g. Daily Mix)
        const isMyLibrary = eidOwner === userId && (eidPl === null || eidPl === -1)
        if (!isMyLibrary) return 0
        const present = new Set(
            response.audios
                .map(a => (typeof a?.audio_id === 'string' ? Number(a.audio_id.split('_')[1]) : 0))
                .filter(n => Number.isInteger(n) && n > 0),
        )
        const sample = response.audios.find(a => typeof a?.audio_id === 'string' && a.audio_id.startsWith(`${userId}_`))?.audio_id || ''
        const format = sample && sample.split('_').length >= 3 ? '3' : '2'
        const prepend = []
        for (const rec of savedTracks) {
            if (present.has(rec.id)) continue
            present.add(rec.id)
            prepend.push({ audio_id: format === '3' ? `${userId}_${rec.id}_fck` : `${userId}_${rec.id}`, track_code: '' })
        }
        if (!prepend.length) return 0
        response.audios.unshift(...prepend)
        return prepend.length
    }

    return 0
}
