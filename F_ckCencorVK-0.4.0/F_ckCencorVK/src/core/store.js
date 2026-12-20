// Layered store of track overrides.
//
//   local  (user edits, highest priority)  >  remote (downloaded list)
//
// Merge is per field: local fields override remote ones. A local entry with `ignoreRemote`
// suppresses the remote entry for that track. Resolved results are memoised, so repeated lookups are O(1).

import { escapeHtml } from './text.js'

const TEXT_FIELDS = ['title', 'artist', 'subtitle']

export class SpoofStore {
    #remote = new Map()
    #local = new Map()
    #cache = new Map()
    #lite = false

    get remoteSize() {
        return this.#remote.size
    }
    get localSize() {
        return this.#local.size
    }
    get lite() {
        return this.#lite
    }

    /** Lite mode keeps only the audio replacement (url, durationSec) and drops text/cover overrides. */
    setLite(value) {
        value = !!value
        if (value !== this.#lite) {
            this.#lite = value
            this.#cache.clear()
        }
    }

    setRemote(entries) {
        this.#remote = entries instanceof Map ? entries : new Map(entries)
        this.#cache.clear()
    }

    setLocal(entries) {
        this.#local = entries instanceof Map ? entries : new Map(entries)
        this.#cache.clear()
    }

    upsertLocal(key, patch) {
        this.#local.set(key, patch)
        this.#cache.delete(key)
    }

    removeLocal(key) {
        this.#local.delete(key)
        this.#cache.delete(key)
    }

    getLocal(key) {
        return this.#local.get(key) ?? null
    }

    getRemote(key) {
        return this.#remote.get(key) ?? null
    }

    localEntries() {
        return this.#local.entries()
    }

    /** Resolved override for a track, or null. */
    get(key) {
        if (this.#cache.has(key)) return this.#cache.get(key)
        const local = this.#local.get(key)
        const remote = local?.ignoreRemote ? undefined : this.#remote.get(key)
        let merged = null
        if (local || remote) {
            const { ignoreRemote: _ignored, ...localFields } = local || {}
            merged = { ...remote, ...localFields }
            if (this.#lite) {
                const kept = {}
                if (merged.url !== undefined) kept.url = merged.url
                if (merged.durationSec !== undefined) kept.durationSec = merged.durationSec
                merged = kept
            }
            if (Object.keys(merged).length === 0) merged = null
        }
        this.#cache.set(key, merged)
        return merged
    }

    *keys() {
        yield* this.#local.keys()
        for (const key of this.#remote.keys()) if (!this.#local.has(key)) yield key
    }

    /** Patch in the form the page-side hooks apply directly (text already escaped when requested). */
    pagePatch(key, { escapeText = true } = {}) {
        const merged = this.get(key)
        if (!merged) return null
        if (!escapeText) return merged
        const out = { ...merged }
        for (const f of TEXT_FIELDS) if (typeof out[f] === 'string') out[f] = escapeHtml(out[f])
        return out
    }

    /** Everything, as [key, pagePatch][] for pushing into the page. */
    exportForPage(opts) {
        const out = []
        for (const key of this.keys()) {
            const patch = this.pagePatch(key, opts)
            if (patch) out.push([key, patch])
        }
        return out
    }
}
