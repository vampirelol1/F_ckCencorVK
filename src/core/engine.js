// Page-side engine: applies the (already merged, already escaped) patches to responses.
// Pure logic, no `window`, so it can be unit-tested in Node. The XHR/fetch plumbing lives in hooks.js.

import { marked } from './mark.js'
import { DEFAULT_INDEX, isAudioItem, itemKey, looksRestricted, objectKey, patchItem, patchObject, playlistSlots, setObjectCover } from './audio-item.js'
import { SYNTH_OWNER, insertIntoArtistList, insertIntoCatalog, synthKey } from './insert.js'
import { buildSavedAudioObject, insertIntoMyMusic, normalizeSavedStore, savedRecordFromTrack } from './library.js'
import { SYNTH_ARTIST_PREFIX, injectSearchResults, learnHeaderAction } from './artists.js'
import { createSeen, insertReleases, noteTrack } from './releases.js'
import { batchRequests, completeSynthetic, flatParams } from './synthetic.js'
import { createAlbumCovers } from './covers.js'
import { applyLyrics, lyricsInText, paramShapes } from './lyrics.js'
import { shape, transformText, walk, transformHtml } from './transform.js'

const LYRICS_URL = /audio\.getLyrics/

/**
 * @param {{enabled:boolean, patches:Map<string,object>, names?:{match:Function}|null, ix:object, jsonRe:RegExp, debug:boolean}} state mutable, owned by the caller
 * @param {{onSeen?:(key:string,title:string,artist:string)=>void, log?:(...a:any[])=>void}} [hooks]
 */
export function createEngine(state, { onSeen, log, onNameMiss, onPatched, onObjectSeen, onInserted, onInsertNote, onMaskedAlbum, onArrayItem, onTrack, onLyrics, onAnswer, onCover, getUserId, onSavedChange } = {}) {
    let found = 0
    let patched = 0
    const shapeLogged = new Set()
    let inserted = 0
    let learnedUserId = 0
    const undoSaved = new Map()
    state.synth ??= new Map() // tracks added to artist lists, by key (see insert.js)
    state.synthLists ??= new Map() // releases added to «Релизы», by key (see releases.js)
    state.saved ??= { v: 1, updatedAt: 0, userId: 0, tracks: [] }
    const vkSeen = createSeen()
    const albumCovers = createAlbumCovers()
    let template = null // a positional track of VK's, the pattern for added ones
    let headerAction = null // real VK «Показать все» header button template learned from live responses
    const resolveUserId = () => {
        const fromHook = Number(getUserId?.()) || 0
        if (fromHook > 0) return fromHook
        if (learnedUserId > 0) return learnedUserId
        return Number(state.saved?.userId) || 0
    }
    const rememberUserId = id => {
        const n = Number(id)
        if (!Number.isInteger(n) || n <= 0) return
        if (learnedUserId !== n) learnedUserId = n
        if (state.saved && state.saved.userId !== n) {
            state.saved = normalizeSavedStore({ ...state.saved, userId: n })
            onSavedChange?.(state.saved)
        }
    }
    const learnUserId = (value, url, request) => {
        if (!value || typeof value !== 'object') return
        if (Number.isInteger(Number(value.statsMeta?.id)) && Number(value.statsMeta.id) > 0) {
            rememberUserId(value.statsMeta.id)
        }
        const checkInfo = (method, body, reqParams) => {
            if (!body || typeof body !== 'object') return
            if (/^account\.(getInfo|getProfileNavigationInfo|getProfileMenuData)$/.test(method)) {
                const id = Number(body.response?.id ?? body.response?.user_id)
                if (Number.isInteger(id) && id > 0) rememberUserId(id)
            } else if (method === 'users.get') {
                const hasForeignIds = Boolean(reqParams?.user_ids && String(reqParams.user_ids).trim())
                if (!hasForeignIds && Array.isArray(body.response) && body.response.length === 1) {
                    const id = Number(body.response[0]?.id)
                    if (Number.isInteger(id) && id > 0) rememberUserId(id)
                }
            }
        }
        const m = String(url).split('?')[0].match(/\/method\/([A-Za-z]+\.[A-Za-z]+)$/)?.[1] || ''
        if (m === 'batch.call' && Array.isArray(value.responses) && request?.body) {
            const reqs = batchRequests(request.body)
            if (reqs) {
                reqs.forEach((one, i) => {
                    const at = value.responses.findIndex(r => r && one.id !== undefined && r.id === one.id)
                    const slot = value.responses[at === -1 ? i : at]
                    checkInfo(one.method, slot?.body, flatParams(one))
                })
            }
        } else {
            checkInfo(m, value, request?.params)
        }
    }
    const savedController = {
        get size() {
            return Array.isArray(state.saved?.tracks) ? state.saved.tracks.length : 0
        },
        get userId() {
            return resolveUserId()
        },
        has(id) {
            const n = Number(id)
            return Array.isArray(state.saved?.tracks) && state.saved.tracks.some(t => t.id === n)
        },
        canRestore(id) {
            return undoSaved.has(Number(id))
        },
        toTrack(id, ownerId) {
            const n = Number(id)
            const list = Array.isArray(state.saved?.tracks) ? state.saved.tracks : []
            const inSaved = list.find(t => t.id === n)
            const rec = inSaved || undoSaved.get(n)
            if (!rec) return null
            return buildSavedAudioObject(rec, ownerId || resolveUserId() || SYNTH_OWNER, { mark: state.mark === true, like: Boolean(inSaved) })
        },
        add(track) {
            const now = Date.now()
            const rec = savedRecordFromTrack(track, now)
            if (!rec) return null
            const cur = normalizeSavedStore(state.saved)
            const next = [rec, ...cur.tracks.filter(t => t.id !== rec.id)]
            state.saved = normalizeSavedStore({ v: 1, updatedAt: now, userId: resolveUserId(), tracks: next })
            undoSaved.delete(rec.id)
            onSavedChange?.(state.saved)
            return rec
        },
        remove(id) {
            const n = Number(id)
            const cur = normalizeSavedStore(state.saved)
            const hit = cur.tracks.find(t => t.id === n)
            if (!hit) return false
            undoSaved.set(n, hit)
            state.saved = normalizeSavedStore({ v: 1, updatedAt: Date.now(), userId: resolveUserId(), tracks: cur.tracks.filter(t => t.id !== n) })
            onSavedChange?.(state.saved)
            return true
        },
        restore(id, ownerId) {
            const n = Number(id)
            const rec = undoSaved.get(n)
            if (!rec) return null
            undoSaved.delete(n)
            const now = Date.now()
            const restoredRec = { ...rec, addedAt: now }
            const cur = normalizeSavedStore(state.saved)
            state.saved = normalizeSavedStore({ v: 1, updatedAt: now, userId: resolveUserId(), tracks: [restoredRec, ...cur.tracks.filter(t => t.id !== n)] })
            onSavedChange?.(state.saved)
            return buildSavedAudioObject(restoredRec, ownerId || resolveUserId() || SYNTH_OWNER, { mark: state.mark === true })
        },
    }
    const noteHeader = value => {
        const learned = learnHeaderAction(value)
        if (learned && (!headerAction || learned.score > headerAction.score)) headerAction = learned
    }
    const synthetic = (text, url, request) =>
        state.enabled && request && (state.synth.size || state.synthLists.size || state.names || savedController.size)
            ? completeSynthetic(text, url, request, {
                  tracks: state.synth,
                  lists: state.synthLists,
                  names: state.names,
                  saved: savedController,
                  mark: state.mark === true,
                  headerAction,
                  template,
                  ix: state.ix || undefined,
                  onAnswer,
              })
            : null

    // Whole-answer changes: saved deleted tracks in «Моя музыка» + virtual FACE search results + missing tracks/releases on real artist pages.
    const applyRoot = (target, targetUrl, params, info) => {
        const methodPath = String(targetUrl).split('?')[0]
        let savedAdded = 0
        if (savedController.size && /(?:catalog\.getAudio$|catalog\.getSection$|audio\.get$|audio\.getIdsBySource$)/.test(methodPath)) {
            savedAdded = insertIntoMyMusic(target, state.saved.tracks, {
                userId: resolveUserId(),
                params,
                mark: info.mark,
                onTrack: t => {
                    state.synth.set(synthKey(t.id), t)
                    onTrack?.(`${t.owner_id}_${t.id}`, t.title, t.artist, t.duration, t.track_id)
                },
                onCover,
                onOwner: id => rememberUserId(id),
            })
            if (savedAdded) {
                inserted += savedAdded
                onInsertNote?.(targetUrl, `из сохранённых: ${savedAdded}`, 'мои треки')
            }
        }
        if (/catalog\.getAudioSearch/.test(targetUrl)) {
            const added = injectSearchResults(target, state.names, state.synth, state.synthLists, params, info)
            if (added) {
                inserted += added
                onInserted?.(added, targetUrl)
                onInsertNote?.(targetUrl, `добавлено в поиск: ${added}`, 'поиск')
            }
            return added > 0 || savedAdded > 0
        }
        if (target?.response?.artists?.some(a => typeof a?.id === 'string' && a.id.startsWith(SYNTH_ARTIST_PREFIX))) return savedAdded > 0
        const byList = /audio\.getAudiosByArtist/.test(targetUrl)
        const byCatalog = !byList && /catalog\.getAudioArtist/.test(targetUrl)
        const bySection = !byList && !byCatalog && /catalog\.getSection/.test(targetUrl)
        if (!byList && !byCatalog && !bySection) return savedAdded > 0
        let n = 0
        if (byList || byCatalog) {
            n = (byList ? insertIntoArtistList : insertIntoCatalog)(target, state.names, state.synth, params, info)
            if (n) {
                inserted += n
                onInserted?.(n, targetUrl)
            }
            onInsertNote?.(targetUrl, n ? `добавлено ${n}` : info.reason || '?')
        }
        let cards = 0
        if (byCatalog || bySection) {
            const beforeLists = state.synthLists.size
            const about = { params, mark: info.mark, minOwn: bySection ? 3 : 1, saved: savedController }
            cards = insertReleases(target, state.names, vkSeen, state.synth, state.synthLists, about)
            if (cards && onCover && state.synthLists.size > beforeLists) {
                for (const { playlist } of state.synthLists.values()) {
                    if (playlist?.photo?.photo_600) onCover(playlist.photo.photo_600)
                }
            }
            if (cards || !/^(нет response|нет блоков с релизами)$/.test(about.reason)) onInsertNote?.(targetUrl, cards ? `добавлено карточек: ${cards}` : about.reason || '?', 'релизы')
        }
        return savedAdded + n + cards > 0
    }

    const rootHook = (value, url, request) => {
        if (!state.enabled || (!state.insert && !savedController.size)) return false
        const info = { mark: state.mark === true, saved: savedController }
        if (/batch\.call/.test(url) && value && Array.isArray(value.responses) && request?.body) {
            const reqs = batchRequests(request.body)
            if (reqs) {
                let changed = false
                reqs.forEach((one, i) => {
                    if (!/^(?:catalog\.getAudio|catalog\.getAudioSearch|catalog\.getAudioArtist|catalog\.getSection|audio\.getAudiosByArtist|audio\.get|audio\.getIdsBySource)$/.test(one.method)) return
                    const at = value.responses.findIndex(r => r && one.id !== undefined && r.id === one.id)
                    const slot = value.responses[at === -1 ? i : at]
                    if (!slot || typeof slot !== 'object' || !slot.body) return
                    let methodUrl = one.method
                    try {
                        methodUrl = new URL(one.method, url).href
                    } catch {
                        /* keep bare method name */
                    }
                    if (applyRoot(slot.body, methodUrl, flatParams(one), info)) changed = true
                })
                return changed
            }
        }
        return applyRoot(value, url, request?.params || {}, info)
    }

    // A patch by id wins; a patch by name (lists of the original addon) only fills what the id patch does not define.
    const lookup = (key, title, artist, duration) => {
        const byKey = state.patches.get(key)
        const names = state.names
        const byName = names ? names.match(title, artist, duration) : null
        if (names && !byName && state.debug && onNameMiss) onNameMiss(title, artist, duration)
        if (!byName) return byKey
        return byKey ? { ...byName, ...byKey } : byName
    }

    const applyItem = item => {
        const ix = state.ix || DEFAULT_INDEX
        const key = itemKey(item, ix)
        if (!key) return false
        found++
        onSeen?.(key, item[ix.title], item[ix.artist]) // original values, before patching
        onTrack?.(key, item[ix.title], item[ix.artist], item[ix.duration])
        if (item.length >= 20 && item[ix.url] && item[ix.owner] !== SYNTH_OWNER) {
            const hasCover = typeof item[ix.covers] === 'string' && /^(?:https?:)?\/\//i.test(item[ix.covers])
            if (!template || (!template[ix.covers] && hasCover)) template = JSON.parse(JSON.stringify(item))
        }
        if (item[ix.owner] === SYNTH_OWNER || savedController.has(item[ix.id])) return false
        noteTrack(vkSeen, item[ix.title], item[ix.artist]) // an added one is not VK's
        if (!state.enabled) return false
        let patch = lookup(key, item[ix.title], item[ix.artist], item[ix.duration])
        onArrayItem?.(item, ix, !!patch)
        if (!patch) return false
        // the cover of VK's own album wins over the one the list brings
        const album = albumCovers.forItem(item, ix)
        if (album && !patch.covers) patch = { ...patch, coverIfMissing: album }
        const urlBefore = item[ix.url]
        const hls = patch.url ? playlistSlots(item, ix) : 0
        const changed = patchItem(item, patch, ix) > 0
        if (changed) {
            if (onCover && typeof item[ix.covers] === 'string' && item[ix.covers]) {
                const firstCover = item[ix.covers].split(',')[0].trim()
                if (/^https?:\/\//i.test(firstCover)) onCover(firstCover)
            }
            patched++
            if (state.mark && patch.url && typeof item[ix.title] === 'string') item[ix.title] = marked(item[ix.title])
            onPatched?.(key, hls ? [...Object.keys(patch), `hls-слотов очищено ${hls}`] : Object.keys(patch), urlBefore, item[ix.url])
        }
        return changed
    }

    const applyObject = obj => {
        const key = objectKey(obj)
        if (!key) return false
        found++
        onSeen?.(key, obj.title, obj.artist)
        onTrack?.(key, obj.title, obj.artist, obj.duration, obj.track_id)
        if (obj.owner_id === SYNTH_OWNER || savedController.has(obj.id)) {
            if (onCover && obj.thumb?.photo_600) onCover(obj.thumb.photo_600)
            return false
        }
        noteTrack(vkSeen, obj.title, obj.artist)
        let patch = state.enabled ? lookup(key, obj.title, obj.artist, obj.duration) : null
        // a greyed-out track has no picture of its own: the cover of VK's own album is the right one, whatever the list brings
        const album = state.enabled && obj.owner_id !== SYNTH_OWNER ? albumCovers.forObject(obj) : ''
        let covered = false
        if (album && patch && !patch.covers) patch = { ...patch, coverIfMissing: album }
        else if (album && !patch && looksRestricted(obj)) {
            setObjectCover(obj, album)
            covered = true
            patched++
        }
        onObjectSeen?.(obj, !!patch) // the original object, before it is changed (the probe caps its own work)
        // VK says "no lyrics" for a track the list has the lyrics of: the button for them must show up
        let lyricsFlag = false
        if (state.enabled && obj.has_lyrics === false && state.names && typeof state.names.lyricsFor === 'function' && state.names.lyricsFor(obj.title, obj.artist, obj.duration)) {
            obj.has_lyrics = true
            lyricsFlag = true
            patched++
        }
        let albumRenamed = false
        if (state.enabled && obj.album && typeof obj.album.title === 'string' && state.names && typeof state.names.albumTitle === 'function') {
            const realAlbum = state.names.albumTitle(obj.album.title, obj.artist)
            if (realAlbum && realAlbum !== obj.album.title) {
                obj.album.title = realAlbum
                albumRenamed = true
                patched++
            }
        }
        if (!patch) return lyricsFlag || covered || albumRenamed
        const urlBefore = obj.url
        const changed = patchObject(obj, patch) > 0
        if (changed) {
            if (obj.thumb?.photo_600) onCover?.(obj.thumb.photo_600)
            patched++
            if (state.mark && patch.url) obj.title = marked(obj.title)
            onPatched?.(key, Object.keys(patch), urlBefore, obj.url)
        }
        return changed || lyricsFlag || albumRenamed
    }

    // Albums and playlists whose title VK masks with asterisks: the real title is known when the list has a track of that album.
    const applyMasked = node => {
        if (!state.enabled || !state.names || typeof state.names.albumTitle !== 'function') return false
        const who = Array.isArray(node.main_artists) ? node.main_artists.map(a => (a && typeof a.name === 'string' ? a.name : '')).join(' ') : typeof node.artist === 'string' ? node.artist : ''
        if (!who) return false
        const real = state.names.albumTitle(node.title, who)
        if (node.title.includes('*')) onMaskedAlbum?.(node.title, who, node.count, !!real)
        if (!real || real === node.title) return false
        node.title = real
        patched++
        return true
    }

    const report = (url, before, parsed) => {
        if (!state.verbose || !log) return
        const nowFound = found - before.found
        if (nowFound > 0) log(`${url}: audio items found=${nowFound}, patched=${patched - before.patched}`)
        else if (parsed !== undefined) {
            const where = String(url).split('?')[0]
            if (!shapeLogged.has(where)) {
                shapeLogged.add(where)
                log(`${where}: JSON parsed but no audio items recognised. Shape: ${shape(parsed)}`)
            }
        }
    }

    // The answer of audio.getLyrics: the real text instead of «*****» (or a text where VK has none), when the list has it.
    const lyricsNote = (request, hit, lines, action, trace = '') => onLyrics?.({ params: paramShapes(request.params), known: hit.known, listed: !!hit.url, loaded: !!(lines && lines.length), action, trace })
    const lyricsLines = request => {
        const params = request.params || {}
        const hit = state.lyrics.find(params)
        const lines = hit.cacheKey || hit.url ? state.lyrics.linesFor(params) : undefined
        const meta = typeof state.lyrics.metaFor === 'function' ? state.lyrics.metaFor(params) : null
        const timestamps = Array.isArray(meta?.timestamps) ? meta.timestamps : []
        return { hit, lines, timestamps, source: meta?.source || '', trace: meta?.trace || '' }
    }
    const batchLyrics = (value, url, request) => {
        if (!/batch\.call/.test(url) || !value || !Array.isArray(value.responses)) return false
        const requests = batchRequests(request.body)
        if (!requests) return false
        let changed = false
        requests.forEach((one, i) => {
            if (one.method !== 'audio.getLyrics') return
            const at = value.responses.findIndex(r => r && one.id !== undefined && r.id === one.id)
            const slot = value.responses[at === -1 ? i : at]
            if (!slot || typeof slot !== 'object' || !slot.body || typeof slot.body !== 'object') return
            const req = { params: flatParams(one) }
            const { hit, lines, timestamps, source, trace } = lyricsLines(req)
            if (!lines || !lines.length) {
                lyricsNote(req, hit, lines, hit.url ? 'строки не получены' : hit.known ? 'текст не найден' : 'трек не опознан', trace)
                return
            }
            const credits = source === 'lrc.red' ? 'lrc.red' : null
            const action = applyLyrics(slot.body, { lines, timestamps }, credits)
            lyricsNote(req, hit, lines, action || 'none', trace)
            if (action === 'replaced' || action === 'added') {
                if (typeof slot.status === 'number' && slot.status >= 400) slot.status = 200
                changed = true
            }
        })
        return changed
    }
    const lyricsText = (text, url, request) => {
        if (!state.enabled || !state.lyrics || !request) return text
        if (LYRICS_URL.test(url)) {
            const { hit, lines, timestamps, source, trace } = lyricsLines(request)
            if (!lines || !lines.length) {
                lyricsNote(request, hit, lines, hit.url ? 'строки не получены' : hit.known ? 'текст не найден' : 'трек не опознан', trace)
                return text
            }
            const done = lyricsInText(text, { lines, timestamps }, source === 'lrc.red' ? 'lrc.red' : null)
            lyricsNote(request, hit, lines, done.action, trace)
            return done.text ?? text
        }
        if (/batch\.call/.test(url) && request.body && String(request.body).includes('audio.getLyrics')) {
            try {
                const value = JSON.parse(text)
                if (batchLyrics(value, url, request)) return JSON.stringify(value)
            } catch {
                /* leave untouched */
            }
        }
        return text
    }
    const lyricsValue = (value, url, request) => {
        if (!state.enabled || !state.lyrics || !request) return false
        if (LYRICS_URL.test(url)) {
            const { hit, lines, timestamps, source, trace } = lyricsLines(request)
            if (!lines || !lines.length) {
                lyricsNote(request, hit, lines, hit.url ? 'строки не получены' : hit.known ? 'текст не найден' : 'трек не опознан', trace)
                return false
            }
            const action = applyLyrics(value, { lines, timestamps }, source === 'lrc.red' ? 'lrc.red' : null)
            lyricsNote(request, hit, lines, action || 'none', trace)
            return action === 'replaced' || action === 'added'
        }
        return batchLyrics(value, url, request)
    }

    return {
        /** Transform a response body. Returns the same string when nothing changed. */
        text(text, url, request) {
            const before = { found, patched }
            let parsed
            // the player asks about an added track or release: VK cannot know it, so its answer is completed here
            const done = synthetic(text, url, request)
            if (done !== null) text = done
            const out = transformText(text, {
                ix: state.ix,
                jsonAllowed: state.jsonRe.test(url),
                onItem: applyItem,
                onObject: applyObject,
                onMasked: applyMasked,
                onRoot: v => rootHook(v, url, request),
                onParsed: v => {
                    parsed = v
                    if (state.enabled) {
                        albumCovers.note(v, url, request)
                        noteHeader(v)
                        learnUserId(v, url, request)
                    }
                },
            })
            report(url, before, parsed)
            return lyricsText(out, url, request)
        },

        /** Transform an already parsed value (XHR with responseType "json") in place. */
        json(value, url, request) {
            const before = { found, patched }
            const ix = state.ix || DEFAULT_INDEX
            if (state.enabled) {
                albumCovers.note(value, url, request)
                noteHeader(value)
                learnUserId(value, url, request)
            }
            const changed = walk(value, {
                ix,
                onItem: applyItem,
                onObject: applyObject,
                onMasked: applyMasked,
                onHtml: s => transformHtml(s, applyItem, ix),
            })
            let answered = false
            if (value && typeof value === 'object') {
                const done = synthetic(JSON.stringify(value), url, request)
                if (done !== null) {
                    for (const k of Object.keys(value)) delete value[k]
                    Object.assign(value, JSON.parse(done))
                    answered = true
                }
            }
            const rooted = rootHook(value, url, request)
            const lyric = lyricsValue(value, url, request)
            report(url, before, value)
            return changed || rooted || lyric || answered
        },

        /**
         * Patch `data-audio` attributes of elements that are already in the DOM (server-rendered rows on a hard page load).
         * This rewrites the data VK's player reads; it does not rewrite text VK already rendered into the row.
         */
        attributes(root) {
            const ix = state.ix || DEFAULT_INDEX
            let changed = 0
            for (const el of root.querySelectorAll('[data-audio]')) {
                let arr
                try {
                    arr = JSON.parse(el.getAttribute('data-audio'))
                } catch {
                    continue
                }
                if (isAudioItem(arr, ix) && applyItem(arr)) {
                    el.setAttribute('data-audio', JSON.stringify(arr))
                    changed++
                }
            }
            return changed
        },

        get stats() {
            return { found, patched, inserted }
        },
    }
}
