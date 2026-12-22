// VK knows nothing about the added tracks and releases, so whatever its player asks about them is answered here.
//
// Seen on the live site when a card is opened: `batch.call` with `audio.getPlaylistById` + `audio.getIdsBySource` inside, and the
// same two methods on their own. To play a track it asks `audio.getById` or `al_audio.php?act=reload_audios`.

import { DEFAULT_INDEX, playlistSlotIndexes } from './audio-item.js'
import { SYNTH_OWNER, bodyToString, completeGetById, synthKey } from './insert.js'
import { completeRelease, releaseAsked } from './releases.js'
import { artistAsked, completeArtistPage } from './artists.js'

const tryJson = text => {
    try {
        return JSON.parse(text)
    } catch {
        return undefined
    }
}

/** The requests inside a `batch.call` body (JSON, or a form field holding JSON), or null. */
export function batchRequests(body) {
    const text = bodyToString(body)
    if (!text || text.length > 2_000_000) return null
    const candidates = [text]
    try {
        const form = new URLSearchParams(text)
        if (form.has('requests')) candidates.push(form.get('requests'))
        candidates.push(decodeURIComponent(text))
    } catch {
        /* not a form */
    }
    for (const candidate of candidates) {
        const json = tryJson(candidate)
        let list = Array.isArray(json) ? json : json?.requests
        if (typeof list === 'string') list = tryJson(list)
        if (Array.isArray(list) && list.length && list.every(r => r && typeof r === 'object' && typeof r.method === 'string')) return list
    }
    return null
}

/** Every plain value of one request of a batch, by its name, whatever the nesting (and inside form-encoded strings). */
export function flatParams(request) {
    const out = {}
    const add = (value, key, depth) => {
        if (depth > 4 || value === null || value === undefined) return
        if (typeof value === 'object') {
            for (const [k, v] of Object.entries(value)) if (depth > 0 || (k !== 'method' && k !== 'id')) add(v, k, depth + 1)
            return
        }
        const s = String(value)
        if (/^[\w.]+=[^&]*(&[\w.]+=[^&]*)+$|^(owner_id|playlist_id|audios|entity_id|source)=/.test(s)) {
            for (const [k, v] of new URLSearchParams(s)) if (!(k in out)) out[k] = v
        }
        if (key && !(key in out)) out[key] = s
    }
    add(request, '', 0)
    return out
}

/** Added tracks a request names, anywhere in its parameters. */
function tracksAsked(params, tracks) {
    const wanted = new Map()
    for (const value of Object.values(params || {})) {
        for (const m of String(value).matchAll(/-1999999999_(\d{9})/g)) {
            const track = tracks.get(synthKey(Number(m[1])))
            if (track) wanted.set(track.id, track)
        }
    }
    return [...wanted.values()]
}

const methodOf = url => (String(url).split('?')[0].match(/\/method\/([A-Za-z]+\.[A-Za-z]+)$/) || [])[1] || ''

/** The answer to one API method, or null when it is not about something added (or the method is not known). */
function answerMethod(method, params, vkAnswer, tracks, lists, names, mark, headerAction) {
    if (method === 'audio.getById') {
        if (!tracksAsked(params, tracks).length) return null
        const done = completeGetById(vkAnswer === undefined ? '' : JSON.stringify(vkAnswer), params, tracks)
        return done ? JSON.parse(done) : null
    }
    const release = completeRelease(`/method/${method}`, params, lists)
    if (release) return release
    return completeArtistPage(`/method/${method}`, params, names, tracks, lists, { mark, headerAction })
}

/** Is this request about an added release, track, or virtual artist at all? */
const concerns = (params, tracks, lists, url = '') => !!artistAsked(url, params) || !!releaseAsked('', params, lists) || tracksAsked(params, tracks).length > 0

const COVER_URL_RE = /(?:vkuserphoto\.ru|userapi\.com)\/.*\.(?:jpg|jpeg|png|webp)/i

function replaceCoverUrls(val, cover) {
    if (typeof val === 'string') {
        if (!COVER_URL_RE.test(val)) return val
        if (!cover) return ''
        return val.includes(',') ? `${cover},${cover}` : cover
    }
    if (Array.isArray(val)) return val.map(v => replaceCoverUrls(v, cover))
    if (val && typeof val === 'object') {
        const out = {}
        for (const [k, v] of Object.entries(val)) {
            if (/^photo_\d+$/.test(k) && typeof v === 'string' && /^(?:https?:)?\/\//i.test(v)) out[k] = cover
            else out[k] = replaceCoverUrls(v, cover)
        }
        return out
    }
    return val
}

/**
 * A positional track (the format of al_audio.php) for an added one. A real item of VK's serves as the pattern when there is one.
 */
export function positionalTrack(track, template, ix = DEFAULT_INDEX) {
    const cover = track.thumb?.photo_600 || track.album?.thumb?.photo_600 || ''
    const a = Array.isArray(template)
        ? JSON.parse(JSON.stringify(template))
        : [0, 0, '', '', '', 0, 0, 0, '', 0, 0, '', '', '//////', '', { duration: 0, content_id: '', puid22: 0 }, '', [], '', '', '', 0, 0, false, '', false, '', false, '', '', 0, []]
    const hlsSlots = new Set(playlistSlotIndexes(a, ix))
    for (let i = 0; i < a.length; i++) {
        if (i === ix.url || i === ix.title || i === ix.artist || hlsSlots.has(i)) continue
        a[i] = replaceCoverUrls(a[i], cover)
    }
    a[ix.id] = track.id
    a[ix.owner] = track.owner_id
    a[ix.url] = track.url
    a[ix.title] = track.title
    a[ix.artist] = track.artist
    a[ix.duration] = track.duration
    a[6] = track.album?.id || 0
    if (a.length > 10) a[10] = (typeof a[10] === 'number' ? a[10] : 0) | 1
    a[ix.covers] = cover ? `${cover},${cover}` : ''
    if (a.length > 15 && a[15] && typeof a[15] === 'object') {
        a[15].content_id = ''
        a[15].duration = track.duration || 0
    }
    a[ix.subtitle] = ''
    if (a.length > 17) a[17] = (track.main_artists || []).map(m => ({ id: m.id, name: m.name }))
    if (a.length > 18) a[18] = ''
    if (a.length > 19) a[19] = track.album ? [track.album.owner_id ?? SYNTH_OWNER, track.album.id, track.album.access_key || 'fck'] : ''
    for (const i of hlsSlots) a[i] = ''
    return a
}

/** `al_audio.php?act=reload_audios`: VK leaves out the ids it does not know, so the added tracks are put into its list. */
function completeReload(text, params, tracks, template, ix) {
    const wanted = tracksAsked(params, tracks)
    if (!wanted.length) return null
    const prefix = (text.match(/^\s*<!--/) || [''])[0]
    const json = tryJson(text.slice(prefix.length))
    const payload = json?.payload
    if (!Array.isArray(payload) || !Array.isArray(payload[1])) return null
    if (!Array.isArray(payload[1][0])) payload[1][0] = []
    const list = payload[1][0]
    const present = new Set(list.map(it => (Array.isArray(it) ? `${it[1]}_${it[0]}` : '')))
    const missing = wanted.filter(t => !present.has(`${SYNTH_OWNER}_${t.id}`))
    if (!missing.length) return null
    list.push(...missing.map(t => positionalTrack(t, template, ix)))
    return prefix + JSON.stringify(json)
}

/**
 * @param {string} text VK's answer
 * @param {{params?:object, body?:any}} request
 * @param {{tracks:Map, lists:Map, template?:any[], ix?:object, onAnswer?:(method:string, params:object, answered:boolean)=>void}} about
 * @returns {string|null} the answer to give the page instead, or null when nothing applies
 */
export function completeSynthetic(text, url, request, { tracks, lists, names, mark, headerAction, template, ix, onAnswer }) {
    if (!request || (!tracks.size && !lists.size && !names)) return null
    if (methodOf(url) === 'batch.call') {
        const requests = batchRequests(request.body)
        if (!requests) return null
        let json
        let changed = false
        requests.forEach((one, i) => {
            const params = flatParams(one)
            if (!concerns(params, tracks, lists)) return
            if (json === undefined) json = tryJson(text) ?? null
            const responses = Array.isArray(json?.responses) ? json.responses : null
            if (!responses) return
            const at = responses.findIndex(r => r && one.id !== undefined && r.id === one.id)
            const slot = responses[at === -1 ? i : at]
            if (!slot || typeof slot !== 'object') return
            const answer = answerMethod(one.method, params, slot.body, tracks, lists, names, mark, headerAction)
            onAnswer?.(one.method, params, !!answer)
            if (!answer) return
            slot.body = answer
            if (typeof slot.status === 'number' && slot.status >= 400) slot.status = 200
            changed = true
        })
        return changed ? JSON.stringify(json) : null
    }
    const params = request.params || {}
    if (/act=reload_audios?(&|$)/.test(url) || params.act === 'reload_audios') {
        const done = completeReload(text, params, tracks, template, ix)
        if (done) onAnswer?.('reload_audios', params, true)
        return done
    }
    const method = methodOf(url)
    if (!method || method === 'audio.getLyrics' || !concerns(params, tracks, lists, url)) return null
    const answer = answerMethod(method, params, tryJson(text), tracks, lists, names, mark, headerAction)
    onAnswer?.(method, params, !!answer)
    return answer ? JSON.stringify(answer) : null
}
