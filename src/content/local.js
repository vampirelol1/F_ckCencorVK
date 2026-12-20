// User overrides: IndexedDB persistence + SpoofStore local layer + live push into the page.

import { sanitizePatch } from '../core/list.js'
import { isTrackKey } from '../core/ids.js'

const MAX_AUDIO_BYTES = 200 * 1024 * 1024

/**
 * @param {{db:any, store:import('../core/store.js').SpoofStore, push:(keys:string[])=>void}} deps
 */
export function createLocal({ db, store, push }) {
    const blobUrls = new Map() // key -> object URL of the stored audio file
    const records = new Map() // key -> { key, patch, audio? }

    function runtimePatch(record) {
        const patch = { ...record.patch }
        if (record.audio) {
            const old = blobUrls.get(record.key)
            if (old) URL.revokeObjectURL(old)
            const url = URL.createObjectURL(record.audio.blob)
            blobUrls.set(record.key, url)
            patch.url = url
        }
        return patch
    }

    function apply(record) {
        records.set(record.key, record)
        store.upsertLocal(record.key, runtimePatch(record))
    }

    function drop(key) {
        records.delete(key)
        const url = blobUrls.get(key)
        if (url) URL.revokeObjectURL(url)
        blobUrls.delete(key)
        store.removeLocal(key)
    }

    return {
        async load() {
            const all = await db.all()
            for (const record of all) if (isTrackKey(record.key)) apply(record)
        },

        has: key => records.has(key),
        get: key => records.get(key) ?? null,
        list: () => [...records.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),

        /**
         * @param {string} key
         * @param {object} input raw form values (title, artist, subtitle, covers, url, durationSec, ignoreRemote)
         * @param {{file?:File|null, keepAudio?:boolean}} [opts] file: new audio file; keepAudio: keep the stored file when no new one is given
         * @returns {Promise<{ok:true}|{ok:false,error:string}>}
         */
        async save(key, input, { file = null, keepAudio = false } = {}) {
            if (!isTrackKey(key)) return { ok: false, error: 'Неверный ID трека. Нужен вид -2001_456 или ссылка на трек.' }
            if (file && file.size > MAX_AUDIO_BYTES) return { ok: false, error: 'Файл больше 200 МБ.' }
            const patch = sanitizePatch(input, { local: true })
            if (!patch) return { ok: false, error: 'Нечего сохранять: заполните хотя бы одно поле (https-ссылки только с https://).' }

            const previous = records.get(key)
            let audio = null
            if (file) audio = { blob: file, name: file.name || 'audio', type: file.type || 'audio/mpeg' }
            else if (keepAudio && previous?.audio) audio = previous.audio
            if (audio) delete patch.url // the object URL is created at runtime and never persisted

            const record = { key, patch, updatedAt: Date.now() }
            if (audio) record.audio = audio
            await db.put(record)
            apply(record)
            push([key])
            return { ok: true }
        },

        async remove(key) {
            await db.remove(key)
            drop(key)
            push([key])
        },

        async clear() {
            const keys = [...records.keys()]
            await db.clear()
            for (const key of keys) drop(key)
            push(keys)
        },

        /** Metadata only (audio files are not exported). The output is also a valid override list. */
        exportJson() {
            const tracks = {}
            for (const record of records.values()) {
                const { ignoreRemote: _drop, ...fields } = record.patch
                if (Object.keys(fields).length) tracks[record.key] = fields
            }
            return { schema: 1, tracks }
        },

        async importJson(json) {
            const source = json && typeof json === 'object' ? (json.tracks && typeof json.tracks === 'object' ? json.tracks : json) : null
            if (!source) return { imported: 0, rejected: 0 }
            let imported = 0
            let rejected = 0
            const keys = []
            for (const [key, raw] of Object.entries(source)) {
                const patch = isTrackKey(key) ? sanitizePatch(raw, { local: true }) : null
                if (!patch) {
                    rejected++
                    continue
                }
                const previous = records.get(key)
                const record = { key, patch, updatedAt: Date.now() }
                if (previous?.audio) {
                    record.audio = previous.audio
                    delete record.patch.url
                }
                await db.put(record)
                apply(record)
                keys.push(key)
                imported++
            }
            if (keys.length) push(keys)
            return { imported, rejected }
        },
    }
}
