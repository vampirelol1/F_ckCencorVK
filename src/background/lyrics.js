// Lyrics files of the list: fetched here (the page may not talk to GitHub), turned into lines + timestamps and kept in the browser cache.

import { lrcToSynced, pickLrcRed, pickLrclibSynced, ttmlToSynced } from '../core/lyrics.js'
import { normArtist, normTitle } from '../core/names.js'

const CACHE = 'fck-lyrics-v2'
const MAX_BYTES = 300 * 1024
const MAX_CACHED = 2500
const MISS_TTL_MS = 10 * 60 * 1000
const PROVIDER_TIMEOUT_MS = 4000
const LRC_RED_CLIENT = 'FckCensorVK/0.5.0.1 (https://github.com/fcensor-data/FkCensorData)'
const lyricsMisses = new Map()

export const isLyricsAddress = url => {
    try {
        const u = new URL(url)
        return u.protocol === 'https:' && u.hostname === 'raw.githubusercontent.com' && !u.username && !u.password
    } catch {
        return false
    }
}

async function putCache(cache, key, value) {
    if (!cache) return
    try {
        await cache.put(key, new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } }))
        const keys = await cache.keys()
        if (keys.length > MAX_CACHED) for (const k of keys.slice(0, 500)) await cache.delete(k)
    } catch {
        /* the cache is only a speed-up */
    }
}

/** @returns {Promise<{lines:string[], timestamps:Array<{begin:number,end:number,line:string}>}|null>} */
export async function loadLyrics(url) {
    if (typeof url !== 'string' || url.length > 400 || !isLyricsAddress(url)) return null
    let cache = null
    try {
        cache = await caches.open(CACHE)
        const hit = await cache.match(url)
        if (hit) {
            const cached = await hit.json()
            if (Array.isArray(cached) && cached.length) return { lines: cached, timestamps: [] }
            if (cached && Array.isArray(cached.lines) && cached.lines.length) {
                return { lines: cached.lines, timestamps: Array.isArray(cached.timestamps) ? cached.timestamps : [] }
            }
        }
    } catch {
        cache = null
    }
    try {
        const response = await fetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'follow' })
        if (!response.ok) return null
        if (Number(response.headers.get('content-length')) > MAX_BYTES) return null
        const text = await response.text()
        if (text.length > MAX_BYTES) return null
        const synced = lrcToSynced(text)
        if (!synced.lines.length) return null
        await putCache(cache, url, synced)
        return synced
    } catch {
        return null
    }
}

async function fetchText(queryUrl, headers = {}, timeoutMs = PROVIDER_TIMEOUT_MS) {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : 0
    try {
        const response = await fetch(queryUrl, {
            credentials: 'omit',
            cache: 'no-store',
            redirect: 'follow',
            headers,
            ...(ctrl ? { signal: ctrl.signal } : {}),
        })
        if (!response.ok) return { ok: false, status: `http:${response.status}`, text: '' }
        if (Number(response.headers.get('content-length')) > MAX_BYTES) return { ok: false, status: 'too-big', text: '' }
        const text = await response.text()
        if (text.length > MAX_BYTES) return { ok: false, status: 'too-big', text: '' }
        return { ok: true, status: 'ok', text }
    } catch (err) {
        return { ok: false, status: err && err.name === 'AbortError' ? 'timeout' : 'err', text: '' }
    } finally {
        if (timer) clearTimeout(timer)
    }
}

async function fetchJson(queryUrl, headers = {}) {
    const res = await fetchText(queryUrl, { accept: 'application/json', ...headers })
    if (!res.ok) return { ok: false, status: res.status, data: null }
    try {
        return { ok: true, status: 'ok', data: JSON.parse(res.text.replace(/^\uFEFF/, '')) }
    } catch {
        return { ok: false, status: 'bad-json', data: null }
    }
}

async function searchLrclib(cleanTitle, cleanArtist, primaryArtist, dur) {
    const r1 = await fetchJson(`https://lrclib.net/api/search?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(primaryArtist)}`)
    if (r1.ok && Array.isArray(r1.data)) {
        const hit = pickLrclibSynced(r1.data, cleanTitle, cleanArtist, dur)
        if (hit && hit.lines.length) return { name: 'lrclib', source: 'lrclib', status: 'ok', lines: hit.lines, timestamps: hit.timestamps }
    }
    const r2 = await fetchJson(`https://lrclib.net/api/search?q=${encodeURIComponent(`${primaryArtist} ${cleanTitle}`)}`)
    if (r2.ok && Array.isArray(r2.data)) {
        const hit = pickLrclibSynced(r2.data, cleanTitle, cleanArtist, dur)
        if (hit && hit.lines.length) return { name: 'lrclib', source: 'lrclib', status: 'ok', lines: hit.lines, timestamps: hit.timestamps }
        return { name: 'lrclib', source: 'lrclib', status: r1.ok ? 'miss' : r1.status, lines: null, timestamps: [] }
    }
    return { name: 'lrclib', source: 'lrclib', status: r1.ok ? 'miss' : r2.status || r1.status, lines: null, timestamps: [] }
}

async function searchLrcRed(cleanTitle, cleanArtist, primaryArtist, dur) {
    const headers = { 'X-Client-ID': LRC_RED_CLIENT }
    let lastStatus = 'miss'
    let hit = null
    for (const q of [`${primaryArtist} ${cleanTitle}`, cleanTitle]) {
        const res = await fetchJson(`https://lrc.red/search.json?q=${encodeURIComponent(q)}`, headers)
        if (!res.ok) {
            lastStatus = res.status
            if (res.status === 'timeout') break
            continue
        }
        const hits = Array.isArray(res.data?.hits) ? res.data.hits : []
        hit = pickLrcRed(hits, cleanTitle, cleanArtist, dur)
        if (hit) break
    }
    if (!hit) return { name: 'lrc.red', source: 'lrc.red', status: lastStatus, lines: null, timestamps: [] }
    const lrc = await fetchText(`https://lrc.red/s/${hit.isrc}.lrc`, headers)
    if (lrc.ok) {
        const synced = lrcToSynced(lrc.text)
        if (synced.lines.length) return { name: 'lrc.red', source: 'lrc.red', status: 'ok', lines: synced.lines, timestamps: synced.timestamps }
    }
    const ttml = await fetchText(`https://lrc.red/s/${hit.isrc}.ttml`, headers)
    if (ttml.ok) {
        const synced = ttmlToSynced(ttml.text)
        if (synced.lines.length) return { name: 'lrc.red', source: 'lrc.red', status: 'ok', lines: synced.lines, timestamps: synced.timestamps }
    }
    return { name: 'lrc.red', source: 'lrc.red', status: ttml.ok || lrc.ok ? 'empty' : ttml.status || lrc.status, lines: null, timestamps: [] }
}

function firstWithLines(promises) {
    return new Promise(resolve => {
        let pending = promises.length
        let settled = false
        const results = new Array(promises.length)
        promises.forEach((p, i) => {
            Promise.resolve(p)
                .then(res => {
                    results[i] = res
                    if (!settled && res && Array.isArray(res.lines) && res.lines.length) {
                        settled = true
                        resolve({ winner: res, results })
                        return
                    }
                    if (--pending === 0 && !settled) {
                        settled = true
                        resolve({ winner: null, results })
                    }
                })
                .catch(() => {
                    results[i] = { name: i === 0 ? 'lrclib' : 'lrc.red', status: 'err', lines: null, timestamps: [] }
                    if (--pending === 0 && !settled) {
                        settled = true
                        resolve({ winner: null, results })
                    }
                })
        })
    })
}

/**
 * Fallback lyrics search via LRCLIB and lrc.red in parallel when the list has no .lrc file for a track.
 * @returns {Promise<{lines:string[]|null, timestamps:Array<{begin:number,end:number,line:string}>, source:string, trace:string}>}
 */
export async function searchLyrics({ title, artist, duration = 0 } = {}) {
    if (typeof title !== 'string' || typeof artist !== 'string') return { lines: null, timestamps: [], source: '', trace: 'bad-query' }
    const cleanTitle = title.trim().slice(0, 200)
    const cleanArtist = artist.trim().slice(0, 200)
    if (!cleanTitle || !cleanArtist) return { lines: null, timestamps: [], source: '', trace: 'empty-query' }
    const normKey = `${normArtist(cleanArtist)}\u0000${normTitle(cleanTitle)}`
    const missAt = lyricsMisses.get(normKey)
    if (missAt && Date.now() - missAt < MISS_TTL_MS) return { lines: null, timestamps: [], source: '', trace: 'cached-miss' }

    const cacheKey = `https://lrclib.net/__cache/${encodeURIComponent(normArtist(cleanArtist))}/${encodeURIComponent(normTitle(cleanTitle))}`
    let cache = null
    try {
        cache = await caches.open(CACHE)
        const hit = await cache.match(cacheKey)
        if (hit) {
            const cached = await hit.json()
            if (Array.isArray(cached) && cached.length) return { lines: cached, timestamps: [], source: 'lrclib', trace: 'cache:lrclib' }
            if (cached && Array.isArray(cached.lines) && cached.lines.length) {
                const src = typeof cached.source === 'string' ? cached.source : ''
                const ts = Array.isArray(cached.timestamps) ? cached.timestamps : []
                return { lines: cached.lines, timestamps: ts, source: src, trace: `cache:${src || 'hit'}${ts.length >= 2 ? ':sync' : ''}` }
            }
        }
    } catch {
        cache = null
    }

    const primaryArtist = cleanArtist.split(/\s*(?:,|&|feat\.?|ft\.?)\s*/i)[0].trim() || cleanArtist
    const dur = Number(duration) || 0
    const { winner, results } = await firstWithLines([
        searchLrclib(cleanTitle, cleanArtist, primaryArtist, dur),
        searchLrcRed(cleanTitle, cleanArtist, primaryArtist, dur),
    ])
    if (winner) {
        const ts = Array.isArray(winner.timestamps) ? winner.timestamps : []
        await putCache(cache, cacheKey, { lines: winner.lines, timestamps: ts, source: winner.source })
        return { lines: winner.lines, timestamps: ts, source: winner.source, trace: `${winner.source}:ok${ts.length >= 2 ? ':sync' : ''}` }
    }
    const trace = results.map(r => `${r?.name || '?'}:${r?.status || 'err'}`).join(', ')
    const allCleanMiss = results.length > 0 && results.every(r => r && r.status === 'miss')
    if (allCleanMiss) {
        if (lyricsMisses.size > 1000) lyricsMisses.clear()
        lyricsMisses.set(normKey, Date.now())
    }
    return { lines: null, timestamps: [], source: '', trace }
}
