// Virtual artist card and search injection strictly for artists completely removed from VK (currently FACE only).
// Keeps VK's native catalog/artist/slider shapes, adds «Показать все» headers learned from live VK responses,
// and serves full sub-pages («Популярное», «Релизы», «Альбомы», «Синглы и EP»).

import { coverObject } from './audio-item.js'
import { SYNTH_OWNER, buildTrack, synthId, synthKey } from './insert.js'
import { marked } from './mark.js'
import { normArtist, normTitle } from './names.js'
import { groupArtistReleases } from './releases.js'

export const SYNTH_ARTIST_PREFIX = 'fck_artist_'
const VIRTUAL_ARTISTS = new Set(['face'])
const VIRTUAL_ALIASES = {
    face: ['face', 'фейс'],
}
const SYNTH_ARTIST_RE = /fck_artist_(\d{9})/
const MAX_ARTIST_RELEASES = 40
const MAX_ARTIST_TRACKS = 80
const MAX_SEARCH_TRACKS = 15
const MAX_SEARCH_RELEASES = 6
const MY_TRACKS_RE = /^мои\b|my\s+(?:music|tracks|audios)/i
const SHOW_ALL_RE = /показать все|show all/i
const ARTIST_TARGET_KEYS = ['artist_id', 'domain', 'entity_id', 'section_id', 'url', 'id']
const SUBPAGE_TARGET_KEYS = ['url', 'section_id', 'artist_id', 'entity_id', 'domain']

export const synthArtistId = normName => `${SYNTH_ARTIST_PREFIX}${synthId('artist:' + normName)}`

export function artistAsked(url, params) {
    const texts = [String(url || '').split('?')[0].split('#')[0]]
    if (params && typeof params === 'object') {
        for (const k of ARTIST_TARGET_KEYS) {
            const v = params[k]
            if (typeof v === 'string' || typeof v === 'number') texts.push(String(v))
        }
    }
    for (const text of texts) {
        const m = SYNTH_ARTIST_RE.exec(text)
        if (m) return `${SYNTH_ARTIST_PREFIX}${m[1]}`
    }
    return ''
}

export function findSynthArtist(id, names) {
    if (!id || !names || typeof names.allArtists !== 'function') return null
    const map = names.allArtists()
    for (const normName of VIRTUAL_ARTISTS) {
        if (synthArtistId(normName) !== id) continue
        return map.get(normName) || null
    }
    return null
}

function hiResCover(url) {
    if (typeof url !== 'string' || !url) return ''
    if (/music-avatars\.music\.yandex\.net|avatars\.yandex\.net/i.test(url)) {
        return url.replace(/\/400x400(?:$|\?)/, '/1200x1200')
    }
    return url
}

function buildArtistRef(artist) {
    const id = synthArtistId(artist.normName)
    const name = artist.normName === 'face' ? 'FACE' : artist.displayName
    const photo = []
    if (artist.cover) {
        photo.push({ url: artist.cover, width: 400, height: 400 })
        const big = hiResCover(artist.cover)
        if (big && big !== artist.cover) photo.push({ url: big, width: 1200, height: 1200 })
    }
    return {
        id,
        domain: id,
        name,
        is_album_cover: false,
        photo,
        is_followed: false,
        can_follow: false,
        bio: '',
    }
}

function buildSynthPlaylist(group, artistRef, id, mark, now) {
    const pl = {
        id,
        owner_id: SYNTH_OWNER,
        type: 'album',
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
        access_key: 'fck',
        track_code: '',
        main_artists: [artistRef],
        album: { type: group.single ? 'single' : 'main_only', view: 'default' },
        main_color: '',
        permissions: { play: true, share: true, edit: false, follow: true, delete: false, boom_download: false, save_as_copy: false },
    }
    if (group.year) pl.year = group.year
    if (group.cover) pl.photo = coverObject(group.cover)
    return pl
}

function materializeArtist(artist, synthTracks, synthLists, { mark = false, maxReleases = MAX_ARTIST_RELEASES, maxTracks = MAX_ARTIST_TRACKS, saved = null } = {}) {
    const artistId = synthArtistId(artist.normName)
    const artistRef = buildArtistRef(artist)
    const groups = [...groupArtistReleases(artist.ownTracks, artist.normName).values()]
    groups.sort((a, b) => (b.year || 0) - (a.year || 0) || (b.date || '').localeCompare(a.date || ''))
    const now = Date.now()
    const savedUserId = Number(saved?.userId) || 0
    const playlists = []
    const allTracks = []
    const seenTrackNorm = new Set()
    for (const group of groups.slice(0, maxReleases)) {
        const plId = synthId(`release:${artist.normName}|${group.key}`)
        const plKey = synthKey(plId)
        const albumInfo = { id: plId, title: group.title, cover: group.cover, access_key: 'fck' }
        const items = group.tracks.map(entry => {
            const track = buildTrack(entry, artistRef, now, albumInfo)
            if (mark) track.title = marked(track.title)
            synthTracks.set(synthKey(track.id), track)
            const outTrack = saved?.has(track.id) ? { ...track, like: true } : track
            if (allTracks.length < maxTracks && !seenTrackNorm.has(entry.norm)) {
                seenTrackNorm.add(entry.norm)
                allTracks.push(outTrack)
            }
            return outTrack
        })
        const playlist = buildSynthPlaylist(group, artistRef, plId, mark, now)
        if (saved && items.length && items.every(t => saved.has(t.id))) {
            playlist.is_following = true
            if (savedUserId > 0) playlist.followed = { owner_id: savedUserId, playlist_id: plId }
        }
        synthLists.set(plKey, { playlist, tracks: items })
        playlists.push(playlist)
    }
    return { artistId, artistRef, tracks: allTracks, playlists }
}

/**
 * Learn a real VK «Показать все» header action template from live VK catalog responses
 * so our virtual artist headers match the exact button schema VK's web client expects.
 * @returns {{layoutName:string, item:object, score:number}|null}
 */
export function learnHeaderAction(root) {
    if (!root || typeof root !== 'object') return null
    const sections = []
    const pushFrom = res => {
        if (!res || typeof res !== 'object') return
        if (Array.isArray(res.catalog?.sections)) sections.push(...res.catalog.sections)
        if (res.section && typeof res.section === 'object') sections.push(res.section)
    }
    pushFrom(root.response)
    if (Array.isArray(root.responses)) {
        for (const r of root.responses) pushFrom(r?.body?.response)
    }
    let best = null
    for (const sec of sections) {
        if (!sec || !Array.isArray(sec.blocks)) continue
        for (const b of sec.blocks) {
            if (!b || typeof b !== 'object') continue
            if (typeof b.id === 'string' && b.id.startsWith('fck_')) continue
            if (b.data_type !== 'none' || typeof b.layout?.name !== 'string' || !/^header/i.test(b.layout.name)) continue
            if (!Array.isArray(b.actions) || !b.actions.length) continue
            for (const item of b.actions) {
                if (!item || typeof item !== 'object') continue
                const type = String(item.action?.type || '')
                const isNav = type === 'open_section' || type === 'open_url'
                const isShowAll = typeof item.title === 'string' && SHOW_ALL_RE.test(item.title)
                if (!isNav && !isShowAll) continue
                const score = (isShowAll ? 2 : 0) + (isNav ? 1 : 0)
                if (!best || score > best.score) {
                    best = {
                        layoutName: b.layout.name,
                        item: JSON.parse(JSON.stringify(item)),
                        score,
                    }
                }
            }
        }
    }
    return best
}

function makeShowAllAction(template, { targetUrl, sectionId, count, refLayoutName, refDataType }) {
    if (template?.item && typeof template.item === 'object') {
        const item = JSON.parse(JSON.stringify(template.item))
        item.title = 'Показать все'
        item.section_id = sectionId
        item.ref_items_count = count
        item.ref_layout_name = refLayoutName
        item.ref_data_type = refDataType
        if (item.action && typeof item.action === 'object') {
            item.action.url = targetUrl
            if ('section_id' in item.action) item.action.section_id = sectionId
            delete item.action.consume_reason
        } else {
            item.action = { type: 'open_section', target: 'internal', url: targetUrl }
        }
        return item
    }
    return {
        action: { type: 'open_section', target: 'internal', url: targetUrl },
        section_id: sectionId,
        title: 'Показать все',
        ref_items_count: count,
        ref_layout_name: refLayoutName,
        ref_data_type: refDataType,
    }
}

function headerBlock(id, title, action, headerAction) {
    const layoutName = headerAction?.layoutName || 'header'
    const block = {
        id,
        data_type: 'none',
        layout: { name: layoutName, title },
        title,
    }
    if (action) block.actions = [action]
    return block
}

function artistSubpage(url, params) {
    const texts = [String(url || '').split('?')[0].split('#')[0]]
    if (params && typeof params === 'object') {
        for (const k of SUBPAGE_TARGET_KEYS) {
            const v = params[k]
            if (typeof v === 'string' || typeof v === 'number') texts.push(String(v))
        }
    }
    for (const raw of texts) {
        const s = raw.split('?')[0].split('#')[0]
        if (/\/albums\/?$/i.test(s) || /_albums$/i.test(s)) return 'albums'
        if (/\/singles\/?$/i.test(s) || /_singles$/i.test(s)) return 'singles'
        if (/\/releases\/?$/i.test(s) || /_releases$/i.test(s)) return 'releases'
        if (/\/(?:top_audios|tracks|audios)\/?$/i.test(s) || /_(?:tracks|top_audios|audios)$/i.test(s)) return 'tracks'
    }
    return ''
}

export function completeArtistPage(url, params, names, synthTracks, synthLists, { mark = false, headerAction = null, saved = null } = {}) {
    const id = artistAsked(url, params)
    if (!id || !names || typeof names.allArtists !== 'function') return null
    const artist = findSynthArtist(id, names)
    if (!artist) return null
    const { artistId, artistRef, tracks, playlists } = materializeArtist(artist, synthTracks, synthLists, { mark, saved })
    const path = String(url || '').split('?')[0]
    if (/audio\.getIdsBySource$/.test(path)) {
        if (params?.source !== 'artist' && !String(params?.entity_id || '').includes(SYNTH_ARTIST_PREFIX)) return null
        return { response: { audios: tracks.map(t => ({ audio_id: `${t.owner_id}_${t.id}`, track_code: '' })) } }
    }
    if (/audio\.getAudiosByArtist$/.test(path)) {
        return { response: { count: tracks.length, items: tracks } }
    }
    if (/catalog\.(getAudioArtist|getSection)$/.test(path)) {
        const pageUrl = `https://vk.ru/artist/${artistId}`
        const subpage = artistSubpage(url, params)
        const albums = playlists.filter(p => p.count >= 2)
        const singles = playlists.filter(p => p.count < 2)
        const baseCrumbs = [
            { label: 'Музыка', href: 'https://vk.ru/audios' },
            { label: artistRef.name, href: pageUrl },
        ]
        const blocks = []
        let section
        let outAudios = tracks
        let outPlaylists = playlists

        if (subpage === 'tracks') {
            blocks.push(
                headerBlock(`fck_hdr_tracks_all_${artistId}`, 'Популярное', null, headerAction),
                {
                    id: `fck_tracks_all_${artistId}`,
                    data_type: 'music_audios',
                    layout: { name: 'list' },
                    audios_ids: tracks.map(t => `${t.owner_id}_${t.id}`),
                    title: 'Популярное',
                },
            )
            section = {
                id: `${artistId}_tracks`,
                title: 'Популярное',
                breadcrumbs: [...baseCrumbs, { label: 'Популярное', href: `${pageUrl}/top_audios` }],
                url: `${pageUrl}/top_audios`,
                blocks,
            }
            outPlaylists = []
        } else if (subpage === 'releases') {
            if (albums.length) {
                const albAction = albums.length > 1
                    ? makeShowAllAction(headerAction, {
                        targetUrl: `${pageUrl}/albums`,
                        sectionId: `${artistId}_albums`,
                        count: albums.length,
                        refLayoutName: 'large_slider',
                        refDataType: 'music_playlists',
                    })
                    : null
                blocks.push(
                    headerBlock(`fck_hdr_albums_${artistId}`, 'Альбомы', albAction, headerAction),
                    {
                        id: `fck_albums_${artistId}`,
                        data_type: 'music_playlists',
                        layout: { name: 'large_slider' },
                        playlists_ids: albums.map(p => `${p.owner_id}_${p.id}`),
                        title: 'Альбомы',
                    },
                )
            }
            if (albums.length && singles.length) {
                blocks.push({ id: `fck_sep_rel_${artistId}`, data_type: 'none', layout: { name: 'separator' } })
            }
            if (singles.length) {
                const sngAction = singles.length > 1
                    ? makeShowAllAction(headerAction, {
                        targetUrl: `${pageUrl}/singles`,
                        sectionId: `${artistId}_singles`,
                        count: singles.length,
                        refLayoutName: 'large_slider',
                        refDataType: 'music_playlists',
                    })
                    : null
                blocks.push(
                    headerBlock(`fck_hdr_singles_${artistId}`, 'Синглы и EP', sngAction, headerAction),
                    {
                        id: `fck_singles_${artistId}`,
                        data_type: 'music_playlists',
                        layout: { name: 'large_slider' },
                        playlists_ids: singles.map(p => `${p.owner_id}_${p.id}`),
                        title: 'Синглы и EP',
                    },
                )
            }
            section = {
                id: `${artistId}_releases`,
                title: 'Релизы',
                breadcrumbs: [...baseCrumbs, { label: 'Релизы', href: `${pageUrl}/releases` }],
                url: `${pageUrl}/releases`,
                blocks,
            }
            outAudios = []
        } else if (subpage === 'albums') {
            blocks.push(
                headerBlock(`fck_hdr_albums_all_${artistId}`, 'Альбомы', null, headerAction),
                {
                    id: `fck_albums_all_${artistId}`,
                    data_type: 'music_playlists',
                    layout: { name: 'list' },
                    playlists_ids: albums.map(p => `${p.owner_id}_${p.id}`),
                    title: 'Альбомы',
                },
            )
            section = {
                id: `${artistId}_albums`,
                title: 'Альбомы',
                breadcrumbs: [...baseCrumbs, { label: 'Релизы', href: `${pageUrl}/releases` }, { label: 'Альбомы', href: `${pageUrl}/albums` }],
                url: `${pageUrl}/albums`,
                blocks,
            }
            outAudios = []
            outPlaylists = albums
        } else if (subpage === 'singles') {
            blocks.push(
                headerBlock(`fck_hdr_singles_all_${artistId}`, 'Синглы и EP', null, headerAction),
                {
                    id: `fck_singles_all_${artistId}`,
                    data_type: 'music_playlists',
                    layout: { name: 'list' },
                    playlists_ids: singles.map(p => `${p.owner_id}_${p.id}`),
                    title: 'Синглы и EP',
                },
            )
            section = {
                id: `${artistId}_singles`,
                title: 'Синглы и EP',
                breadcrumbs: [...baseCrumbs, { label: 'Релизы', href: `${pageUrl}/releases` }, { label: 'Синглы и EP', href: `${pageUrl}/singles` }],
                url: `${pageUrl}/singles`,
                blocks,
            }
            outAudios = []
            outPlaylists = singles
        } else {
            blocks.push({ id: `fck_banner_${artistId}`, data_type: 'artist', layout: { name: 'banner' }, actions: [], artists_ids: [artistId] })
            if (tracks.length) {
                const tracksAction = makeShowAllAction(headerAction, {
                    targetUrl: `${pageUrl}/top_audios`,
                    sectionId: `${artistId}_tracks`,
                    count: tracks.length,
                    refLayoutName: 'triple_stacked_slider',
                    refDataType: 'music_audios',
                })
                blocks.push(
                    headerBlock(`fck_hdr_tracks_${artistId}`, 'Популярное', tracksAction, headerAction),
                    {
                        id: `fck_tracks_${artistId}`,
                        data_type: 'music_audios',
                        layout: { name: 'triple_stacked_slider' },
                        audios_ids: tracks.map(t => `${t.owner_id}_${t.id}`),
                        title: 'Популярное',
                    },
                )
            }
            if (playlists.length) {
                const relAction = makeShowAllAction(headerAction, {
                    targetUrl: `${pageUrl}/releases`,
                    sectionId: `${artistId}_releases`,
                    count: playlists.length,
                    refLayoutName: 'large_slider',
                    refDataType: 'music_playlists',
                })
                blocks.push(
                    { id: `fck_sep_${artistId}`, data_type: 'none', layout: { name: 'separator' } },
                    headerBlock(`fck_hdr_rel_${artistId}`, 'Релизы', relAction, headerAction),
                    {
                        id: `fck_rel_${artistId}`,
                        data_type: 'music_playlists',
                        layout: { name: 'large_slider' },
                        playlists_ids: playlists.map(p => `${p.owner_id}_${p.id}`),
                        title: 'Релизы',
                    },
                )
            }
            section = {
                id: `fck_sec_${artistId}`,
                title: artistRef.name,
                breadcrumbs: baseCrumbs,
                url: pageUrl,
                blocks,
            }
        }

        return {
            response: {
                catalog: { default_section: section.id, sections: [section] },
                section,
                artists: [artistRef],
                audios: outAudios,
                playlists: outPlaylists,
            },
        }
    }
    return null
}

function findSearchTracksTarget(blocks) {
    let heading = ''
    let myTracksIdx = -1
    const candidates = []
    blocks.forEach((b, idx) => {
        if (!b || typeof b !== 'object') return
        const own = [b.title, b.layout?.title].find(t => typeof t === 'string' && t) || ''
        if (b.data_type === 'music_audios' && Array.isArray(b.audios_ids)) {
            const title = own || heading
            if (MY_TRACKS_RE.test(title.trim())) myTracksIdx = idx
            else candidates.push(b)
            heading = ''
        } else if (own) {
            heading = own
        } else if (b.data_type === 'none' && b.layout?.name === 'separator') {
            heading = ''
        }
    })
    const best = candidates.find(b => b.layout?.name === 'triple_stacked_slider') || candidates[0] || null
    return { target: best, myTracksIdx }
}

function matchVirtualArtist(query, names) {
    if (!names || typeof names.allArtists !== 'function') return null
    const qa = normArtist(query)
    const qt = normTitle(query)
    if (qa.length < 2 && qt.length < 2) return null
    const map = names.allArtists()
    for (const normName of VIRTUAL_ARTISTS) {
        const artist = map.get(normName)
        if (!artist) continue
        const aliases = VIRTUAL_ALIASES[normName] || [normName]
        const isArtistQuery = aliases.some(a => qa === a || (qa.length >= 3 && a.startsWith(qa)))
        if (isArtistQuery) {
            const sorted = [...artist.ownTracks].sort((a, b) => (b.year || 0) - (a.year || 0) || (b.date || '').localeCompare(a.date || ''))
            return { artist, tracks: sorted.slice(0, MAX_SEARCH_TRACKS), isArtistQuery: true }
        }
        const matchingTracks = artist.ownTracks.filter(t => {
            if (!qt) return false
            if (t.norm === qt) return true
            if (qt.length >= 3 && (t.norm.startsWith(qt) || t.norm.includes(qt))) return true
            const alNorm = t.album ? normTitle(t.album) : ''
            return qt.length >= 3 && alNorm && (alNorm === qt || alNorm.includes(qt))
        })
        if (matchingTracks.length) {
            matchingTracks.sort((a, b) => (b.norm === qt ? 1 : 0) - (a.norm === qt ? 1 : 0) || (b.year || 0) - (a.year || 0))
            return { artist, tracks: matchingTracks.slice(0, MAX_SEARCH_TRACKS), isArtistQuery: false }
        }
    }
    return null
}

export function injectSearchResults(root, names, synthTracks, synthLists, params = {}, info = {}) {
    const response = root && typeof root === 'object' ? root.response : null
    if (!response || typeof response !== 'object') return 0
    const query = typeof params.query === 'string' ? params.query.trim() : typeof params.q === 'string' ? params.q.trim() : ''
    if (query.length < 2 || params.start_from) return 0
    const sections = Array.isArray(response.catalog?.sections) ? response.catalog.sections : []
    if (!sections.length) return 0
    const sec = sections[0]
    const blocks = sec && Array.isArray(sec.blocks) ? sec.blocks : null
    if (!blocks || !blocks.length) return 0
    if (blocks.every(b => b && b.data_type === 'search_suggestions')) return 0
    const hit = matchVirtualArtist(query, names)
    if (!hit) return 0
    const { artist, tracks: matchedTracks } = hit
    const artistRef = buildArtistRef(artist)
    const artistId = artistRef.id
    const mark = info.mark === true
    let added = 0
    response.links ??= []
    if (!response.links.some(l => l && l.id === artistId)) {
        response.links.push({
            id: artistId,
            image: artist.cover ? [{ url: artist.cover, width: 400, height: 400 }] : [],
            meta: { content_type: 'artist', icon: '', track_code: '', additional_entities: [] },
            subtitle: 'Исполнитель',
            title: artistRef.name,
            url: `https://vk.ru/artist/${artistId}`,
        })
    }
    const linkBlock = blocks.find(b => b && b.data_type === 'links' && Array.isArray(b.links_ids))
    if (linkBlock) {
        if (!linkBlock.links_ids.includes(artistId)) linkBlock.links_ids.unshift(artistId)
    } else {
        blocks.unshift(
            { id: 'fck_search_artists_hdr', data_type: 'none', layout: { name: 'header', title: 'Артисты' }, title: 'Артисты' },
            { id: 'fck_search_artists', data_type: 'links', layout: { name: 'slider' }, links_ids: [artistId], title: 'Артисты' },
        )
    }
    added++
    if (matchedTracks.length) {
        response.audios ??= []
        const trackIds = []
        const seenNorm = new Set()
        const now = Date.now()
        for (const entry of matchedTracks) {
            if (seenNorm.has(entry.norm)) continue
            seenNorm.add(entry.norm)
            const track = buildTrack(entry, artistRef, now)
            if (info.saved?.has(track.id)) track.like = true
            if (mark) track.title = marked(track.title)
            const key = synthKey(track.id)
            synthTracks.set(key, track)
            if (!response.audios.some(a => a && a.owner_id === SYNTH_OWNER && a.id === track.id)) response.audios.push(track)
            trackIds.push(key)
            added++
        }
        const { target: audioBlock, myTracksIdx } = findSearchTracksTarget(blocks)
        if (audioBlock) {
            const fresh = trackIds.filter(id => !audioBlock.audios_ids.includes(id))
            audioBlock.audios_ids.unshift(...fresh)
        } else {
            const newBlocks = [
                { id: 'fck_search_tracks_hdr', data_type: 'none', layout: { name: 'header', title: 'Треки' }, title: 'Треки' },
                { id: 'fck_search_tracks', data_type: 'music_audios', layout: { name: 'triple_stacked_slider' }, audios_ids: trackIds, title: 'Треки' },
            ]
            if (myTracksIdx >= 0) blocks.splice(myTracksIdx + 1, 0, ...newBlocks)
            else blocks.push(...newBlocks)
        }
    }
    const { playlists } = materializeArtist(artist, synthTracks, synthLists, {
        mark,
        maxReleases: MAX_SEARCH_RELEASES,
        maxTracks: MAX_ARTIST_TRACKS,
        saved: info.saved || null,
    })
    if (playlists.length) {
        response.playlists ??= []
        const plBlock = blocks.find(b => b && b.data_type === 'music_playlists' && Array.isArray(b.playlists_ids))
        const sample = plBlock?.playlists_ids?.find(x => typeof x === 'string') || ''
        const useThreePart = sample.split('_').length >= 3
        const plIds = []
        for (const pl of playlists) {
            if (!response.playlists.some(p => p && p.owner_id === SYNTH_OWNER && p.id === pl.id)) response.playlists.push(pl)
            plIds.push(useThreePart ? `${pl.owner_id}_${pl.id}_fck` : `${pl.owner_id}_${pl.id}`)
            added++
        }
        if (plBlock) {
            const fresh = plIds.filter(id => !plBlock.playlists_ids.includes(id))
            plBlock.playlists_ids.unshift(...fresh)
        } else {
            blocks.push(
                { id: 'fck_search_rel_hdr', data_type: 'none', layout: { name: 'header', title: 'Релизы' }, title: 'Релизы' },
                { id: 'fck_search_rel', data_type: 'music_playlists', layout: { name: 'large_slider' }, playlists_ids: plIds, title: 'Релизы' },
            )
        }
    }
    return added
}
