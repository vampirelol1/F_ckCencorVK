// Page-side engine: applies the (already merged, already escaped) patches to responses.
// Pure logic, no `window`, so it can be unit-tested in Node. The XHR/fetch plumbing lives in hooks.js.

import { DEFAULT_INDEX, isAudioItem, itemKey, objectKey, patchItem, patchObject, playlistSlots } from './audio-item.js'
import { completeGetById, insertIntoArtistList, insertIntoCatalog } from './insert.js'
import { shape, transformText, walk, transformHtml } from './transform.js'

/**
 * @param {{enabled:boolean, patches:Map<string,object>, names?:{match:Function}|null, ix:object, jsonRe:RegExp, debug:boolean}} state mutable, owned by the caller
 * @param {{onSeen?:(key:string,title:string,artist:string)=>void, log?:(...a:any[])=>void}} [hooks]
 */
export function createEngine(state, { onSeen, log, onNameMiss, onPatched, onObjectSeen, onInserted, onInsertNote, onMaskedAlbum, onArrayItem } = {}) {
    let found = 0
    let patched = 0
    const shapeLogged = new Set()
    let inserted = 0
    state.synth ??= new Map() // tracks added to artist lists, by key (see insert.js)

    // Whole-answer changes: the list's tracks that VK does not have are added to an artist's track list.
    const rootHook = (value, url, request) => {
        if (!state.enabled || !state.insert || !state.names) return false
        const byList = /audio\.getAudiosByArtist/.test(url)
        const byCatalog = !byList && /catalog\.getAudioArtist/.test(url)
        if (!byList && !byCatalog) return false
        const info = {}
        const n = (byList ? insertIntoArtistList : insertIntoCatalog)(value, state.names, state.synth, request?.params || {}, info)
        if (n) {
            inserted += n
            onInserted?.(n, url)
        }
        onInsertNote?.(url, n ? `добавлено ${n}` : info.reason || '?')
        return n > 0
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
        if (!state.enabled) return false
        const patch = lookup(key, item[ix.title], item[ix.artist], item[ix.duration])
        onArrayItem?.(item, ix, !!patch)
        if (!patch) return false
        const urlBefore = item[ix.url]
        const hls = patch.url ? playlistSlots(item, ix) : 0
        const changed = patchItem(item, patch, ix) > 0
        if (changed) {
            patched++
            onPatched?.(key, hls ? [...Object.keys(patch), `hls-слотов очищено ${hls}`] : Object.keys(patch), urlBefore, item[ix.url])
        }
        return changed
    }

    const applyObject = obj => {
        const key = objectKey(obj)
        if (!key) return false
        found++
        onSeen?.(key, obj.title, obj.artist)
        const patch = state.enabled ? lookup(key, obj.title, obj.artist, obj.duration) : null
        onObjectSeen?.(obj, !!patch) // the original object, before it is changed (the probe caps its own work)
        if (!patch) return false
        const urlBefore = obj.url
        const changed = patchObject(obj, patch) > 0
        if (changed) {
            patched++
            onPatched?.(key, Object.keys(patch), urlBefore, obj.url)
        }
        return changed
    }

    // Albums and playlists whose title VK masks with asterisks: the real title is known when the list has a track of that album.
    const applyMasked = node => {
        if (!state.enabled || !state.names || typeof state.names.albumTitle !== 'function') return false
        const who = Array.isArray(node.main_artists) ? node.main_artists.map(a => (a && typeof a.name === 'string' ? a.name : '')).join(' ') : typeof node.artist === 'string' ? node.artist : ''
        if (!who) return false
        const real = state.names.albumTitle(node.title, who)
        onMaskedAlbum?.(node.title, who, node.count, !!real)
        if (!real) return false
        node.title = real
        patched++
        return true
    }

    const report = (url, before, parsed) => {
        if (!state.debug || !log) return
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

    return {
        /** Transform a response body. Returns the same string when nothing changed. */
        text(text, url, request) {
            const before = { found, patched }
            let parsed
            if (state.enabled && state.synth.size && /audio\.getById/.test(url) && request) {
                // the player asks for an added track by id: VK cannot know it, so its answer is completed here
                const done = completeGetById(text, request.params, state.synth)
                if (done) text = done
            }
            const out = transformText(text, {
                ix: state.ix,
                jsonAllowed: state.jsonRe.test(url),
                onItem: applyItem,
                onObject: applyObject,
                onMasked: applyMasked,
                onRoot: v => rootHook(v, url, request),
                onParsed: v => {
                    parsed = v
                },
            })
            report(url, before, parsed)
            return out
        },

        /** Transform an already parsed value (XHR with responseType "json") in place. */
        json(value, url, request) {
            const before = { found, patched }
            const ix = state.ix || DEFAULT_INDEX
            const changed = walk(value, {
                ix,
                onItem: applyItem,
                onObject: applyObject,
                onMasked: applyMasked,
                onHtml: s => transformHtml(s, applyItem, ix),
            })
            const rooted = rootHook(value, url, request)
            report(url, before, value)
            return changed || rooted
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
