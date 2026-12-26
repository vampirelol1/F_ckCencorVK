// Releases VK no longer shows: the list's tracks of an artist, grouped by album, appear as cards on the artist's «Релизы».
//
// A card is a copy of one of VK's own playlist objects of that page (so it has every field VK's interface expects), with an id
// from the same reserved range as the added tracks. VK knows nothing about it, so the requests made when it is opened are
// answered here (see completeRelease). Which requests VK makes for that is not documented: the common ones are covered.

import { coverObject } from './audio-item.js'
import { SYNTH_OWNER, buildTrack, dominantArtist, looksLikeWrongArtist, synthId, synthKey } from './insert.js'
import { marked } from './mark.js'
import { maskPattern, normArtist, normTitle } from './names.js'

const MAX_RELEASES = 30
const MEMORY_LIMIT = 4000
const SINGLES = /сингл|single|(^|\W)ep($|\W)/i
const NOT_SINGLES = /альбом|album|плейлист|playlist|сборник/i
const ALBUMS = /альбом|album/i
const GENERIC_ALBUM_ARTISTS = new Set(['various artists', 'сборник', 'va', 'various'])
// fields of the copied card that describe the original and must not be carried over
const DROP = ['original', 'followed', 'year', 'thumbs', 'main_color', 'subtitle', 'meta', 'audios', 'featured_artists', 'exclusive', 'badge', 'card_subtitle', 'restriction', 'restrictions', 'content_restricted']

/** Does this track's release belong to `artistName`, rather than a compilation or another artist's album where they are only featured? */
function isOwnRelease(entry, artistName) {
    if (entry.albumType === 'compilation') return false
    if (Array.isArray(entry.albumArtists) && entry.albumArtists.length) {
        if (entry.albumArtists.every(a => GENERIC_ALBUM_ARTISTS.has(a))) return false
        return entry.albumArtists.includes(artistName)
    }
    return (entry.primaryArtist || normArtist(entry.artists?.[0])) === artistName
}

/** What VK has shown in this page session: titles of releases and of tracks. */
export const createSeen = () => ({ releases: new Set(), masked: [], tracks: [] })

export function noteTrack(seen, title, artist) {
    if (typeof title !== 'string' || typeof artist !== 'string') return
    seen.tracks.push([normTitle(title), ` ${normArtist(artist)} `])
    if (seen.tracks.length > MEMORY_LIMIT) seen.tracks.splice(0, 500)
}

function noteRelease(seen, title) {
    if (typeof title !== 'string' || !title) return
    const norm = normTitle(title)
    if (norm && seen.releases.size < MEMORY_LIMIT) seen.releases.add(norm)
    const pattern = maskPattern(title)
    if (pattern && seen.masked.length < 500 && !seen.masked.some(p => p.source === pattern.source)) seen.masked.push(pattern)
}

const hasRelease = (seen, norm) => seen.releases.has(norm) || seen.masked.some(p => p.test(norm))
const hasTrack = (seen, norm, artist) => seen.tracks.some(([t, a]) => t === norm && a.includes(` ${artist} `))

const idOf = s => {
    const [owner, id] = String(s).split('_')
    return `${owner}_${id}`
}

function blocksOf(response) {
    const sections = [...(Array.isArray(response.catalog?.sections) ? response.catalog.sections : []), ...(response.section ? [response.section] : [])]
    const blocks = [...sections.flatMap(s => (s && Array.isArray(s.blocks) ? s.blocks : [])), ...(response.block ? [response.block] : [])]
    // the heading of a slider is often its own block in front of it
    let heading = ''
    let headingHasMore = false
    const out = []
    for (const b of blocks) {
        if (!b || typeof b !== 'object') continue
        const own = [b.title, b.layout?.title].find(t => typeof t === 'string' && t) || ''
        if (Array.isArray(b.playlists_ids)) {
            const hasMore = Boolean(b.next_from || (Array.isArray(b.actions) && b.actions.length) || headingHasMore)
            out.push({ block: b, title: own || heading, hasMore })
            heading = ''
            headingHasMore = false
        } else if (own) {
            heading = own
            headingHasMore = Array.isArray(b.actions) && b.actions.length > 0
        }
    }
    // a page that shows one list only (the «view all» page) keeps its name in the section or the breadcrumbs
    for (const s of sections) {
        const title = typeof s?.title === 'string' ? s.title : ''
        const crumbs = Array.isArray(s?.breadcrumbs) ? s.breadcrumbs : []
        const name = title || crumbs[crumbs.length - 1]?.label || ''
        for (const row of out) if (!row.title && Array.isArray(s.blocks) && s.blocks.includes(row.block)) row.title = String(name)
    }
    return out
}

function card(template, group, artist, id, accessKey, mark, now) {
    const p = JSON.parse(JSON.stringify(template))
    for (const k of DROP) delete p[k]
    Object.assign(p, {
        id,
        owner_id: SYNTH_OWNER,
        title: mark ? marked(group.title) : group.title,
        description: '',
        count: group.tracks.length,
        followers: 0,
        plays: 0,
        create_time: group.date || group.year ? Math.floor((Date.parse(group.date || `${group.year}-01-01`) || now) / 1000) : 0,
        update_time: Math.floor(now / 1000),
        genres: [],
        is_following: false,
        is_explicit: false,
        subtitle_badge: false,
        play_button: true,
        access_key: accessKey,
        track_code: '',
        main_artists: artist.ref ? [artist.ref] : [],
        album: { type: group.single ? 'single' : 'main_only', view: template.album?.view || 'default' },
        main_color: '',
        permissions: { play: true, share: true, edit: false, follow: true, delete: false, boom_download: false, save_as_copy: false },
    })
    if (group.year) p.year = group.year
    if (group.cover) p.photo = coverObject(group.cover)
    else delete p.photo
    return p
}

/** Group an artist's own tracks from the list by album (a track without a known album is its own single). */
export function groupArtistReleases(entries, artistName) {
    const groups = new Map()
    for (const entry of Array.isArray(entries) ? entries : []) {
        if (!isOwnRelease(entry, artistName)) continue
        const title = entry.album || entry.title
        const key = normTitle(title)
        if (!key) continue
        let group = groups.get(key)
        if (!group) groups.set(key, (group = { key, title, cover: entry.cover, year: 0, date: '', trackCount: 0, markedSingle: false, single: true, altKeys: [], tracks: [] }))
        if (!group.cover && entry.cover) group.cover = entry.cover
        if (entry.altAlbum) {
            const ak = normTitle(entry.altAlbum)
            if (ak && ak !== group.key && !group.altKeys.includes(ak)) group.altKeys.push(ak)
        }
        if (group.tracks.some(t => t.norm === entry.norm)) continue
        group.tracks.push(entry)
        if (entry.year && (!group.year || entry.year < group.year)) group.year = entry.year
        if (entry.date && (!group.date || entry.date < group.date)) group.date = entry.date
        if (entry.trackCount > group.trackCount) group.trackCount = entry.trackCount
        if (entry.albumType === 'single' || entry.single) group.markedSingle = true
    }
    for (const group of groups.values()) {
        const effectiveCount = Math.max(group.trackCount, group.tracks.length)
        const isKnownAlbum = effectiveCount >= 5
        const isKnownEpOrSingle = group.markedSingle || (group.trackCount > 0 && effectiveCount <= 4)
        if (!isKnownEpOrSingle && (group.year || group.date) && (isKnownAlbum || group.tracks.length >= 2)) group.single = false
        delete group.markedSingle
    }
    return groups
}

/**
 * @param {{releases:Set, masked:RegExp[], tracks:Array}} seen what VK showed in this session (see createSeen)
 * @param {Map} tracks registry of added tracks (by key)
 * @param {Map} lists registry of added releases: key -> { playlist, tracks }
 * @param {{params?:object, mark?:boolean, minOwn?:number, reason?:string}} [info]
 * @returns {number} how many cards were added
 */
export function insertReleases(root, names, seen, tracks, lists, info = {}) {
    const response = root && typeof root === 'object' ? root.response : null
    if (!response || typeof response !== 'object' || !names || typeof names.forArtist !== 'function') return (info.reason = 'нет response'), 0
    const playlists = Array.isArray(response.playlists) ? response.playlists.filter(p => p && typeof p === 'object') : []
    for (const p of playlists) if (p.owner_id !== SYNTH_OWNER) noteRelease(seen, p.title)
    const rows = blocksOf(response).filter(r => r.block.playlists_ids.length && r.block.playlists_ids.every(x => typeof x === 'string'))
    if (!playlists.length || !rows.length) return (info.reason = 'нет блоков с релизами'), 0
    if (info.params?.start_from) return (info.reason = 'не первая страница'), 0

    const byId = new Map(playlists.map(p => [`${p.owner_id}_${p.id}`, p]))
    const cardsOf = row => row.block.playlists_ids.map(s => byId.get(idOf(s))).filter(Boolean)
    const artist = dominantArtist(rows.flatMap(cardsOf))
    if (!artist) return (info.reason = 'артист не определён'), 0
    const byArtist = p => Array.isArray(p.main_artists) && p.main_artists.some(a => a && normArtist(a.name) === artist.name)
    const own = rows.filter(row => {
        const mine = cardsOf(row).filter(byArtist).length
        return mine >= (info.minOwn || 1) && mine * 2 > row.block.playlists_ids.length
    })
    const byLength = (a, b) => b.block.playlists_ids.length - a.block.playlists_ids.length
    const singles = own.find(r => SINGLES.test(r.title)) ?? own.filter(r => !NOT_SINGLES.test(r.title)).sort(byLength)[0]
    const albums = own.find(r => ALBUMS.test(r.title) && r !== singles)
    if (!singles && !albums) return (info.reason = 'нет подходящего блока релизов этого артиста'), 0
    const dedicatedSingles = Boolean(singles && SINGLES.test(singles.title))
    const artistEntries = names.forArtist(artist.name)
    const ownEntries = artistEntries.filter(entry => isOwnRelease(entry, artist.name))
    const realAudios = Array.isArray(response.audios) ? response.audios.filter(a => a && a.owner_id !== SYNTH_OWNER) : []
    const vkTitles = [...playlists.filter(p => p.owner_id !== SYNTH_OWNER), ...realAudios].map(x => x.title)
    if (looksLikeWrongArtist(vkTitles, ownEntries)) return (info.reason = `чужой тёзка «${artist.name}»`), 0

    // the list's tracks of the artist, one group per album (a track without a known album is its own single)
    const groups = groupArtistReleases(artistEntries, artist.name)
    const missing = [...groups.values()].filter(g => !hasRelease(seen, g.key) && !(g.altKeys && g.altKeys.some(k => hasRelease(seen, k))))
    if (!missing.length) return (info.reason = `альбомы артиста «${artist.name}» из списка: ${groups.size}, все уже есть в ВК`), 0
    missing.sort((a, b) => (b.year || 0) - (a.year || 0) || (b.date || '').localeCompare(a.date || ''))

    const isTruncatedSlider = row => {
        if (!row || !/slider/i.test(String(row.block.layout?.name || ''))) return false
        return Boolean(row.hasMore || row.block.playlists_ids.length >= 10)
    }
    const minYearFor = row => {
        if (!isTruncatedSlider(row)) return 0
        let min = 0
        for (const p of cardsOf(row)) {
            if (p.owner_id !== SYNTH_OWNER && p.year > 0 && (!min || p.year < min)) min = p.year
        }
        return min
    }
    const rowMinYear = new Map()
    for (const r of [singles, albums]) if (r) rowMinYear.set(r, minYearFor(r))

    let count = 0
    for (const group of missing.slice(0, MAX_RELEASES)) {
        const row = group.single ? singles : albums || (!dedicatedSingles ? singles : null)
        if (!row) continue
        const minYear = rowMinYear.get(row) || 0
        if (minYear > 0 && (!group.year || group.year < minYear)) continue
        const template = cardsOf(row).find(byArtist)
        const sample = row.block.playlists_ids.find(s => idOf(s) === `${template.owner_id}_${template.id}`) || ''
        const format = sample.split('_').length >= 3 ? 3 : 2
        const id = synthId(`release:${artist.name}|${group.key}`)
        const key = synthKey(id)
        if (byId.has(key)) continue
        const accessKey = format === 3 || template.access_key ? 'fck' : ''
        const albumInfo = { id, title: group.title, cover: group.cover, access_key: accessKey || 'fck' }
        const now = Date.now()
        const items = group.tracks.map(entry => {
            const track = buildTrack(entry, artist.ref, now, albumInfo)
            if (info.mark) track.title = marked(track.title)
            tracks.set(synthKey(track.id), track)
            return track
        })
        const playlist = card(template, group, artist, id, accessKey, info.mark, now)
        if (info.saved && group.tracks.length && group.tracks.every(e => info.saved.has(synthId(e.url)))) {
            playlist.is_following = true
            if (info.saved.userId > 0) playlist.followed = { owner_id: info.saved.userId, playlist_id: id }
        }
        lists.set(key, { playlist, tracks: items })
        response.playlists.push(playlist)
        byId.set(key, playlist)
        const ids = row.block.playlists_ids
        ids.splice(placeFor(ids, byId, playlist), 0, format === 3 ? `${SYNTH_OWNER}_${id}_fck` : key)
        count++
    }
    return count
}

/**
 * Where a card goes among VK's: VK lists releases newest first. Before the first one that is older (an earlier year, or the same
 * year and uploaded before this one came out); at the end when nothing is older, or when the date is not known.
 */
function placeFor(ids, byId, card) {
    if (!card.year) return ids.length
    const at = ids.findIndex(s => {
        const other = byId.get(idOf(s))
        if (!other) return false
        if (!other.year) return other.owner_id === SYNTH_OWNER
        return other.year < card.year || (other.year === card.year && Number(other.create_time) < card.create_time)
    })
    return at === -1 ? ids.length : at
}

const IGNORED_REF_KEYS = new Set(['ref', 'prev_screen', 'context', 'from'])

/** Which added release a request asks about, or null. */
export function releaseAsked(href, params, lists) {
    if (!lists.size) return null
    const texts = [String(href || '').split('?')[0]]
    for (const [k, v] of Object.entries(params || {})) {
        if (IGNORED_REF_KEYS.has(k)) continue
        texts.push(String(v))
    }
    for (const text of texts) {
        for (const m of text.matchAll(/-1999999999_(\d{9})/g)) {
            const hit = lists.get(synthKey(Number(m[1])))
            if (hit) return hit
        }
    }
    if (String(params?.owner_id) === String(SYNTH_OWNER)) {
        const hit = lists.get(synthKey(Number(params.playlist_id ?? params.album_id ?? params.id)))
        if (hit) return hit
    }
    return null
}

/**
 * The answer to a request about an added release: VK can only say it does not exist, so the whole answer is written here.
 * @returns {object|null} the answer, or null when the request is not one of the known kinds
 */
export function completeRelease(url, params, lists, saved = null) {
    const hit = releaseAsked(url, params, lists)
    if (!hit) return null
    const { playlist } = hit
    const userId = Number(saved?.userId) || 0
    const tracks = hit.tracks.map(t => ({ ...t, like: Boolean(saved?.has(t.id)) }))
    const allSaved = Boolean(saved && hit.tracks.length && hit.tracks.every(t => saved.has(t.id)))
    const outPlaylist = allSaved
        ? { ...playlist, is_following: true, ...(userId > 0 ? { followed: { owner_id: userId, playlist_id: playlist.id } } : {}) }
        : playlist
    const path = String(url).split('?')[0]
    if (/audio\.getPlaylist(?:ById)?$|execute\.getPlaylist$/.test(path)) {
        if (params?.extra_fields === '0' || params?.extra_fields === 'false') return { response: outPlaylist }
        const duration = tracks.reduce((sum, t) => sum + (Number(t.duration) || 0), 0)
        const artists = (Array.isArray(outPlaylist.main_artists) ? outPlaylist.main_artists : []).map(a => ({ ...a, is_album_cover: false, photo: Array.isArray(a.photo) ? a.photo : [] }))
        return { response: { playlist: outPlaylist, artists, extra_recommendations_section_id: '', duration } }
    }
    // the list of the tracks of the card: ids only, the player asks for each of them afterwards
    if (/audio\.getIdsBySource$/.test(path)) return { response: { audios: tracks.map(t => ({ audio_id: `${t.owner_id}_${t.id}`, track_code: '' })) } }
    if (/audio\.get$/.test(path)) return { response: { count: tracks.length, items: tracks } }
    if (/catalog\.(getAudio|getSection|getPlaylist|getAudioPlaylist)$/.test(path)) {
        const ids = tracks.map(t => `${t.owner_id}_${t.id}`)
        const block = { id: 'fckcensor_tracks', data_type: 'music_audios', layout: { name: 'list' }, audios_ids: ids }
        const section = { id: 'fckcensor', title: outPlaylist.title, blocks: [block] }
        return { response: { catalog: { default_section: section.id, sections: [section] }, section, audios: tracks, playlists: [outPlaylist] } }
    }
    return null
}
