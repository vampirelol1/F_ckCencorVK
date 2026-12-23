// The real covers of VK's albums. A track VK has greyed out comes without its own picture (or with a blurred one), and the picture
// Yandex Music has for it is often another one. Its ALBUM in VK still shows the right cover: it is in the header of the opened
// album (a playlist object) and on the album's tracks that are not taken down. Both pass through the answers, so they are noted
// here and given to the other tracks of that album.

import { isAudioObject, looksRestricted } from './audio-item.js'
import { trackKey } from './ids.js'
import { batchRequests, flatParams } from './synthetic.js'

const LIMIT = 5000
const MAX_DEPTH = 14
// only VK's own picture hosts: a cover the extension itself has put on a track must never be taken for the album's
const VK_IMAGE = /^https:\/\/[a-z0-9.-]+\.(?:vkuserphoto\.ru|userapi\.com|vk\.ru|vk\.com|vkuseraudio\.ru|mycdn\.me)\//i
const ID = /^-?\d+$/

const pick = photo => {
    if (!photo || typeof photo !== 'object') return ''
    for (const k of ['photo_600', 'photo_300', 'photo_270', 'photo_1200', 'photo_135']) if (typeof photo[k] === 'string' && VK_IMAGE.test(photo[k])) return photo[k]
    return ''
}

const keyOf = (owner, id) => (ID.test(String(owner)) && ID.test(String(id)) ? `${owner}_${id}` : '')

const PROXY_COVER_HOSTS = new Set(['avatars.yandex.net', 'music-avatars.music.yandex.net'])
const PROXY_COVER_RE = /https:\/\/(?:avatars\.yandex\.net|music-avatars\.music\.yandex\.net|raw\.githubusercontent\.com)\/[^"\\,\s<>']+/gi

/** True only for external cover image URLs allowed to be proxied by the extension service worker. */
export function isProxyCoverUrl(url) {
    if (typeof url !== 'string' || !url || url.length > 2048) return false
    try {
        const u = new URL(url)
        if (u.protocol !== 'https:' || u.username || u.password) return false
        const host = u.hostname.toLowerCase()
        if (PROXY_COVER_HOSTS.has(host)) return true
        if (host === 'raw.githubusercontent.com' && u.pathname.includes('/covers/')) return true
        return false
    } catch {
        return false
    }
}

/** Extract unique proxyable cover URLs from a raw JSON/HTML response string. */
export function extractProxyCoverUrls(text) {
    if (typeof text !== 'string' || !text) return []
    const found = new Set()
    PROXY_COVER_RE.lastIndex = 0
    let m
    while ((m = PROXY_COVER_RE.exec(text))) {
        const raw = m[0]
        if (isProxyCoverUrl(raw)) found.add(raw)
    }
    return [...found]
}

export function createAlbumCovers() {
    const covers = new Map() // album key -> address
    const members = new Map() // track key -> album key, from «which tracks does this album have»

    const put = (map, key, value, replace) => {
        if (!key || !value || (!replace && map.has(key))) return
        if (map.size >= LIMIT && !map.has(key)) map.delete(map.keys().next().value)
        map.set(key, value)
    }

    const visit = (node, depth) => {
        if (node === null || typeof node !== 'object' || depth > MAX_DEPTH) return
        if (Array.isArray(node)) {
            for (const v of node) visit(v, depth + 1)
            return
        }
        if (isAudioObject(node)) {
            const album = node.album
            if (album && typeof album === 'object' && !looksRestricted(node)) put(covers, keyOf(album.owner_id, album.id), pick(album.thumb), false)
            return
        }
        // a release's header: it has artists (a user's own playlist does not, and its picture says nothing about its tracks)
        if (node.photo && typeof node.title === 'string' && Array.isArray(node.main_artists) && node.main_artists.length) put(covers, keyOf(node.owner_id, node.id), pick(node.photo), true)
        for (const v of Object.values(node)) visit(v, depth + 1)
    }

    /** `audio.getIdsBySource` for an album: remember which tracks are its own (they may come without an `album` field). */
    const source = (params, answer) => {
        const entity = String(params?.entity_id ?? '').match(/^(-?\d+)_(\d+)/)
        const audios = answer?.response?.audios
        if (!entity || !Array.isArray(audios)) return
        for (const a of audios) {
            const id = String(a?.audio_id ?? '').match(/^(-?\d+)_(\d+)/)
            if (id) put(members, trackKey(id[1], id[2]), `${entity[1]}_${entity[2]}`, true)
        }
    }

    const forKey = key => (key ? covers.get(key) || '' : '')

    return {
        /** Look through a parsed answer BEFORE its tracks are patched. */
        note(value, url, request) {
            visit(value, 0)
            const where = String(url).split('?')[0]
            if (where.endsWith('audio.getIdsBySource')) source(request?.params, value)
            else if (where.endsWith('batch.call') && Array.isArray(value?.responses)) {
                const requests = batchRequests(request?.body) || []
                requests.forEach((one, i) => {
                    if (one.method !== 'audio.getIdsBySource') return
                    const hit = value.responses.find(r => r && one.id !== undefined && r.id === one.id) ?? value.responses[i]
                    source(flatParams(one), hit?.body)
                })
            }
        },
        /** The album cover of a track object, or ''. */
        forObject(o) {
            return forKey(keyOf(o.album?.owner_id, o.album?.id)) || forKey(members.get(trackKey(o.owner_id, o.id)))
        },
        /** The same for a positional track (al_audio.php): slot 19 holds [owner, id, access_key] of the album. */
        forItem(item, ix) {
            const album = Array.isArray(item[19]) ? item[19] : []
            return forKey(keyOf(album[0], album[1])) || forKey(members.get(trackKey(item[ix.owner], item[ix.id])))
        },
    }
}
