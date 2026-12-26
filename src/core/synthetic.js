// VK knows nothing about the added tracks and releases, so whatever its player asks about them is answered here.
//
// Seen on the live site when a card is opened: `batch.call` with `audio.getPlaylistById` + `audio.getIdsBySource` inside, and the
// same two methods on their own. To play a track it asks `audio.getById` or `al_audio.php?act=reload_audios`.

import { DEFAULT_INDEX, playlistSlotIndexes } from './audio-item.js'
import { SYNTH_OWNER, bodyToString, synthKey } from './insert.js'
import { isSynthTrackId } from './library.js'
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

/** Added tracks (synthetic `-1999999999_<id>` or saved `<userId>_<id>`) a request names, anywhere in its parameters. */
function tracksAsked(params, tracks, saved) {
    const wanted = new Map()
    for (const value of Object.values(params || {})) {
        const text = String(value)
        for (const m of text.matchAll(/(-?\d+)_(9\d{8})(?=$|[^\d])/g)) {
            const owner = Number(m[1])
            const id = Number(m[2])
            if (!isSynthTrackId(id)) continue
            if (owner === SYNTH_OWNER) {
                const track = tracks.get(synthKey(id)) || saved?.toTrack(id, SYNTH_OWNER)
                if (track) wanted.set(`${owner}_${id}`, { ...track, like: Boolean(saved?.has(id)) })
            } else if (saved?.has(id)) {
                const track = saved.toTrack(id, owner)
                if (track) wanted.set(`${owner}_${id}`, track)
            }
        }
    }
    return [...wanted.values()]
}

function addTargetFromParams(params) {
    const direct = Number(params?.audio_id ?? params?.aid)
    if (isSynthTrackId(direct)) {
        const owner = Number(params?.owner_id ?? params?.oid) || 0
        return { id: direct, owner }
    }
    const raw = `${params?.audios || ''} ${params?.audio_ids || ''}`
    for (const m of raw.matchAll(/(-?\d+)_(9\d{8})(?=$|[^\d])/g)) {
        const id = Number(m[2])
        if (isSynthTrackId(id)) return { id, owner: Number(m[1]) || 0 }
    }
    return { id: 0, owner: 0 }
}

function deleteTargetFromParams(params) {
    const direct = Number(params?.audio_id ?? params?.aid)
    if (isSynthTrackId(direct)) {
        const owner = Number(params?.owner_id ?? params?.oid) || 0
        return { id: direct, owner }
    }
    for (const m of String(params?.audios || '').matchAll(/(-?\d+)_(9\d{8})(?=$|[^\d])/g)) {
        const id = Number(m[2])
        if (isSynthTrackId(id)) return { id, owner: Number(m[1]) || 0 }
    }
    return { id: 0, owner: 0 }
}

function isSavedMutation(method, params, tracks, saved, lists) {
    if (method === 'audio.add') {
        const { id, owner: oid } = addTargetFromParams(params)
        if (params?.group_id && String(params.group_id) !== '0') return false
        return (oid === SYNTH_OWNER || (saved?.userId > 0 && oid === saved.userId)) && isSynthTrackId(id) && Boolean(tracks.get(synthKey(id)) || saved?.has(id))
    }
    if (method === 'audio.delete') {
        const { id } = deleteTargetFromParams(params)
        return id > 0 && Boolean(saved?.has(id))
    }
    if (method === 'audio.restore') {
        const id = Number(params?.audio_id ?? params?.aid)
        return isSynthTrackId(id) && Boolean(saved?.canRestore(id))
    }
    if (method === 'audio.followPlaylist' && lists) {
        const oid = Number(params?.owner_id)
        const pid = Number(params?.playlist_id ?? params?.id)
        return oid === SYNTH_OWNER && lists.has(synthKey(pid))
    }
    if (method === 'audio.deletePlaylist' && lists) {
        const pid = Number(params?.playlist_id ?? params?.id)
        return lists.has(synthKey(pid))
    }
    return false
}

const methodOf = url => (String(url).split('?')[0].match(/\/method\/([A-Za-z]+\.[A-Za-z]+)$/) || [])[1] || ''

/** Answer `audio.getById` for synthetic & saved tracks, preserving the exact requested `owner_id`. */
function completeGetByIdWithSaved(vkAnswer, wanted) {
    const body = vkAnswer && typeof vkAnswer === 'object' ? vkAnswer : null
    const wantedKeys = new Set(wanted.map(t => `${t.owner_id}_${t.id}`))
    const existing = body && Array.isArray(body.response) ? body.response.filter(x => x && !wantedKeys.has(`${x.owner_id}_${x.id}`)) : []
    return { response: [...existing, ...wanted] }
}

/** The answer to one API method, or null when it is not about something added (or the method is not known). */
function answerMethod(method, params, vkAnswer, tracks, lists, names, mark, headerAction, saved) {
    if (method === 'audio.add' && isSavedMutation(method, params, tracks, saved)) {
        const { id, owner } = addTargetFromParams(params)
        const srcOwner = owner || SYNTH_OWNER
        const track = tracks.get(synthKey(id)) || saved?.toTrack(id, SYNTH_OWNER)
        if (!track || !saved) return null
        const savedRec = saved.add(track)
        if (!savedRec) return null
        return {
            response: {
                items_count: 1,
                errors_count: 0,
                items: [
                    {
                        new_audio_id: savedRec.id,
                        audio_raw_id: `${srcOwner}_${id}`,
                        new_owner_id: saved.userId || SYNTH_OWNER,
                    },
                ],
                errors: [],
            },
        }
    }
    if (method === 'audio.delete' && isSavedMutation(method, params, tracks, saved)) {
        const { id, owner } = deleteTargetFromParams(params)
        if (!saved?.remove(id)) return null
        const ownerId = saved.userId > 0 ? saved.userId : owner || SYNTH_OWNER
        return { response: { audio_ids: [`${ownerId}_${id}`] } }
    }
    if (method === 'audio.restore' && isSavedMutation(method, params, tracks, saved)) {
        const id = Number(params.audio_id ?? params.aid)
        const owner = Number(params.owner_id) || 0
        const restored = saved?.restore(id, owner)
        return restored ? { response: restored } : null
    }
    if (method === 'audio.followPlaylist' && isSavedMutation(method, params, tracks, saved, lists)) {
        const pid = Number(params.playlist_id ?? params.id)
        const hit = lists.get(synthKey(pid))
        if (!hit || !saved) return null
        for (const t of hit.tracks) saved.add(t)
        return { response: { playlist_id: hit.playlist.id, owner_id: saved.userId || SYNTH_OWNER } }
    }
    if (method === 'audio.deletePlaylist' && isSavedMutation(method, params, tracks, saved, lists)) {
        const pid = Number(params.playlist_id ?? params.id)
        const hit = lists.get(synthKey(pid))
        if (!hit || !saved) return null
        for (const t of hit.tracks) saved.remove(t.id)
        return { response: 1 }
    }
    if (method === 'audio.getById') {
        const wanted = tracksAsked(params, tracks, saved)
        if (!wanted.length) return null
        return completeGetByIdWithSaved(vkAnswer, wanted)
    }
    const release = completeRelease(`/method/${method}`, params, lists, saved)
    if (release) return release
    return completeArtistPage(`/method/${method}`, params, names, tracks, lists, { mark, headerAction, saved })
}

/** Is this request about an added release, track, saved track mutation, or virtual artist at all? */
const concerns = (method, params, tracks, lists, url = '', saved = null) =>
    isSavedMutation(method, params, tracks, saved, lists) ||
    !!artistAsked(url, params) ||
    !!releaseAsked('', params, lists) ||
    tracksAsked(params, tracks, saved).length > 0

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
    if (a.length > 13) a[13] = '//////'
    a[ix.covers] = cover ? `${cover},${cover}` : ''
    if (a.length > 15 && a[15] && typeof a[15] === 'object') {
        a[15].content_id = ''
        a[15].duration = track.duration || 0
    }
    a[ix.subtitle] = ''
    if (a.length > 17) a[17] = (track.main_artists || []).map(m => ({ id: m.id, name: m.name }))
    if (a.length > 18) a[18] = ''
    if (a.length > 19) a[19] = track.album ? [track.album.owner_id ?? SYNTH_OWNER, track.album.id, track.album.access_key || 'fck'] : ''
    if (a.length > 20) a[20] = ''
    for (const i of hlsSlots) a[i] = ''
    if (a.length > 12) a[12] = JSON.stringify({ like: Boolean(track.like) }) // clear any template streams while keeping like flag for player bar
    return a
}

/** `al_audio.php?act=reload_audios`: VK leaves out the ids it does not know, so the added/saved tracks are placed in exact requested order. */
function completeReload(text, params, tracks, template, ix, saved) {
    const wanted = tracksAsked(params, tracks, saved)
    if (!wanted.length) return null
    const prefix = (text.match(/^\s*<!--/) || [''])[0]
    const json = tryJson(text.slice(prefix.length))
    const payload = json?.payload
    if (!Array.isArray(payload) || !Array.isArray(payload[1])) return null
    if (!Array.isArray(payload[1][0])) payload[1][0] = []
    const list = payload[1][0]
    const byKey = new Map()
    for (const it of list) {
        if (Array.isArray(it)) byKey.set(`${it[1]}_${it[0]}`, it)
    }
    let added = false
    for (const t of wanted) {
        const key = `${t.owner_id}_${t.id}`
        if (!byKey.has(key)) {
            byKey.set(key, positionalTrack(t, template, ix))
            added = true
        }
    }
    if (!added) return null
    const ordered = []
    const used = new Set()
    for (const m of String(params?.audio_ids || '').matchAll(/(-?\d+)_(\d+)/g)) {
        const key = `${Number(m[1])}_${Number(m[2])}`
        if (used.has(key) || !byKey.has(key)) continue
        used.add(key)
        ordered.push(byKey.get(key))
    }
    for (const [key, item] of byKey) {
        if (!used.has(key)) ordered.push(item)
    }
    payload[1][0] = ordered
    return prefix + JSON.stringify(json)
}

/**
 * @param {string} text VK's answer
 * @param {{params?:object, body?:any}} request
 * @param {{tracks:Map, lists:Map, saved?:object, template?:any[], ix?:object, onAnswer?:(method:string, params:object, answered:boolean)=>void}} about
 * @returns {string|null} the answer to give the page instead, or null when nothing applies
 */
export function completeSynthetic(text, url, request, { tracks, lists, names, mark, headerAction, template, ix, onAnswer, saved }) {
    if (!request || (!tracks.size && !lists.size && !names && !saved?.size)) return null
    if (methodOf(url) === 'batch.call') {
        const requests = batchRequests(request.body)
        if (!requests) return null
        let json
        let changed = false
        requests.forEach((one, i) => {
            const params = flatParams(one)
            if (!concerns(one.method, params, tracks, lists, '', saved)) return
            if (json === undefined) json = tryJson(text) ?? null
            const responses = Array.isArray(json?.responses) ? json.responses : null
            if (!responses) return
            const at = responses.findIndex(r => r && one.id !== undefined && r.id === one.id)
            const slot = responses[at === -1 ? i : at]
            if (!slot || typeof slot !== 'object') return
            const answer = answerMethod(one.method, params, slot.body, tracks, lists, names, mark, headerAction, saved)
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
        const done = completeReload(text, params, tracks, template, ix, saved)
        if (done) onAnswer?.('reload_audios', params, true)
        return done
    }
    if ((/act=add(&|$)/.test(url) || params.act === 'add') && isSavedMutation('audio.add', params, tracks, saved)) {
        const { id } = addTargetFromParams(params)
        const track = tracks.get(synthKey(id)) || saved?.toTrack(id, SYNTH_OWNER)
        if (track && saved?.add(track)) {
            onAnswer?.('audio.add', params, true)
            return JSON.stringify({ payload: [0, [positionalTrack(track, template, ix)]] })
        }
    }
    if ((/act=delete_audio(&|$)/.test(url) || params.act === 'delete_audio') && isSavedMutation('audio.delete', params, tracks, saved)) {
        const { id } = deleteTargetFromParams(params)
        if (saved?.remove(id)) {
            onAnswer?.('audio.delete', params, true)
            return JSON.stringify({ payload: [0, []] })
        }
    }
    if ((/act=restore_audio(&|$)/.test(url) || params.act === 'restore_audio') && isSavedMutation('audio.restore', params, tracks, saved)) {
        const id = Number(params.aid ?? params.audio_id)
        if (saved?.restore(id)) {
            onAnswer?.('audio.restore', params, true)
            return JSON.stringify({ payload: [0, []] })
        }
    }
    const method = methodOf(url)
    if (!method || method === 'audio.getLyrics' || !concerns(method, params, tracks, lists, url, saved)) return null
    const answer = answerMethod(method, params, tryJson(text), tracks, lists, names, mark, headerAction, saved)
    onAnswer?.(method, params, !!answer)
    return answer ? JSON.stringify(answer) : null
}
