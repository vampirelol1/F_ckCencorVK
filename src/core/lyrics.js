// Lyrics. VK hides profanity in the text of songs behind asterisks («Я объебошился *****, ******* ********»), and for a few
// tracks it has no text at all. The community list has the real text as .lrc files (one per Yandex track id); the answer of
// `audio.getLyrics` is completed from them.
//
// Pure functions only: the page-side provider (src/inject/lyrics.js) and the service worker (src/background/lyrics.js) use them.

import { maskPattern, normArtist, normTitle } from './names.js'

export const MAX_LINES = 600
export const MAX_LINE = 400
export const LYRICS_DURATION_TOLERANCE = 15

// «[ar:Artist]», «[ti:Title]», «[offset:+200]»: tags of the file, not lines of the song
const TAG_LINE = /^\[[a-z]{2,10}:[^\]]*\]$/i
// «[00:12.34]» (a line) and «<00:12.34>» (a word of the enhanced format)
const LINE_TIME = /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g
const LINE_TIME_CAP = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g
const WORD_TIME = /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g
const OFFSET_TAG = /^\[offset:\s*([+-]?\d+)\s*\]$/i
const DEFAULT_LINE_MS = 4000

const cleanLine = raw => {
    let s = String(raw || '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/</g, '\uFF1C')
        .replace(/>/g, '\uFF1E')
        .replace(/\s+/g, ' ')
        .trim()
    if (s.length > MAX_LINE) s = s.slice(0, MAX_LINE)
    return s
}

const fracToMs = frac => {
    if (!frac) return 0
    if (frac.length === 1) return Number(frac) * 100
    if (frac.length === 2) return Number(frac) * 10
    return Number(frac.slice(0, 3))
}

/**
 * Text of an .lrc file -> lines of the song as VK writes them (`lyrics.text`): no times, no tags, an empty string between
 * stanzas, never two empty strings in a row. The text is untrusted: control characters are dropped and `<` / `>` are replaced by
 * look-alikes, so that nothing in it can ever become markup.
 * @returns {string[]}
 */
export function lrcToLines(text) {
    if (typeof text !== 'string' || !text) return []
    const lines = []
    for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
        const trimmed = raw.trim()
        if (TAG_LINE.test(trimmed)) continue
        const s = cleanLine(trimmed.replace(LINE_TIME, '').replace(WORD_TIME, ''))
        if (!s && (!lines.length || lines[lines.length - 1] === '')) continue
        lines.push(s)
        if (lines.length >= MAX_LINES) break
    }
    while (lines.length && lines[lines.length - 1] === '') lines.pop()
    return lines
}

/**
 * Text of an .lrc file -> plain lines + karaoke timestamps `[{ begin, end, line }]` in milliseconds.
 * Empty timed lines act as pause markers (closing the previous line's `end`) and are omitted from `timestamps`.
 * @returns {{lines:string[], timestamps:Array<{begin:number,end:number,line:string}>}}
 */
export function lrcToSynced(text) {
    const lines = lrcToLines(text)
    if (typeof text !== 'string' || !text) return { lines, timestamps: [] }
    let offsetMs = 0
    const rawRows = text.replace(/^\uFEFF/, '').split(/\r?\n/)
    for (const raw of rawRows) {
        const m = OFFSET_TAG.exec(raw.trim())
        if (m) {
            offsetMs = Number(m[1]) || 0
            break
        }
    }
    const timed = []
    for (const raw of rawRows) {
        const trimmed = raw.trim()
        if (TAG_LINE.test(trimmed)) continue
        const marks = [...trimmed.matchAll(LINE_TIME_CAP)]
        if (!marks.length) continue
        const line = cleanLine(trimmed.replace(LINE_TIME, '').replace(WORD_TIME, ''))
        for (const m of marks) {
            const ms = Number(m[1]) * 60_000 + Number(m[2]) * 1000 + fracToMs(m[3]) + offsetMs
            timed.push({ begin: Math.max(0, Math.round(ms)), line })
        }
    }
    timed.sort((a, b) => a.begin - b.begin)
    const timestamps = []
    for (let i = 0; i < timed.length && timestamps.length < MAX_LINES; i++) {
        const item = timed[i]
        if (!item.line) continue
        const next = timed[i + 1]
        const end = next && next.begin > item.begin ? next.begin : item.begin + DEFAULT_LINE_MS
        timestamps.push({ begin: item.begin, end, line: item.line })
    }
    return { lines, timestamps: timestamps.length >= 2 ? timestamps : [] }
}

/** A line with a hidden word: «*****», «у*****сь». */
export const isMaskedLine = line => typeof line === 'string' && (/\*{2,}/.test(line) || /\p{L}\*|\*\p{L}/u.test(line))

/** Candidates for "which track is this request about": every `owner_id_id` written anywhere in the parameters, and every plain number. */
export function lyricCandidates(params) {
    const keys = []
    const numbers = []
    for (const value of Object.values(params && typeof params === 'object' ? params : {})) {
        const s = String(value)
        if (s.length > 200) continue
        for (const m of s.matchAll(/(-?\d{1,12})_(\d{1,12})/g)) keys.push(`${m[1]}_${m[2]}`)
        if (/^\d{4,12}$/.test(s)) numbers.push(s)
    }
    return { keys, numbers }
}

/** Only the names of the parameters and the shape of their values (digits and long words hidden): safe to show in a report. */
export function paramShapes(params) {
    return Object.entries(params && typeof params === 'object' ? params : {})
        .slice(0, 14)
        .map(([k, v]) => {
            const s = String(v)
            // values of anything that sounds like a secret are never shown, not even their shape
            const shape = /token|key|hash|sid|secret|sig|auth/i.test(k) ? '*' : s.length > 40 ? 'long' : s.replace(/\d+/g, '#').replace(/[A-Za-z]{4,}/g, 'a…')
            // a JSON body read as a form gives a «name» full of values: show only real names
            return /^[A-Za-z_][\w.\[\]-]{0,29}$/.test(k) ? `${k}=${shape}` : 'json-тело'
        })
        .join(' ')
}

/**
 * Put the list's lines (and optional synced timestamps) into a parsed `audio.getLyrics` answer, in place.
 *  - `payload`: `string[]` or `{ lines: string[], timestamps?: Array<{ begin, end, line }> }`.
 *  - VK has no text (an error, or an empty one): the answer becomes a normal one with our text;
 *  - VK's text hides words: it is replaced;
 *  - VK's clean text lacks timestamps while we have timestamps: upgraded;
 *  - otherwise: nothing changes (`kept`).
 * @returns {'replaced'|'added'|'kept'|false}
 */
export function applyLyrics(body, payload, credits = null) {
    const isArr = Array.isArray(payload)
    const lines = isArr ? payload : payload && Array.isArray(payload.lines) ? payload.lines : null
    const rawTs = !isArr && payload && Array.isArray(payload.timestamps) ? payload.timestamps : null
    if (!body || typeof body !== 'object' || Array.isArray(body) || !lines || !lines.length) return false
    const timestamps =
        rawTs && rawTs.length >= 2
            ? rawTs
                  .filter(t => t && Number.isFinite(Number(t.begin)) && Number.isFinite(Number(t.end)) && typeof t.line === 'string' && t.line.trim())
                  .slice(0, MAX_LINES)
                  .map(t => ({ begin: Math.max(0, Math.round(Number(t.begin))), end: Math.max(0, Math.round(Number(t.end))), line: String(t.line) }))
            : null
    const hasTs = !!(timestamps && timestamps.length >= 2)
    const response = body.response && typeof body.response === 'object' && !Array.isArray(body.response) ? body.response : null
    const lyrics = response && response.lyrics && typeof response.lyrics === 'object' ? response.lyrics : null
    const current = lyrics && Array.isArray(lyrics.text) ? lyrics.text : null
    const currentTs = lyrics && Array.isArray(lyrics.timestamps) ? lyrics.timestamps : null
    const currentTsLines = currentTs ? currentTs.map(t => (t && typeof t.line === 'string' ? t.line : '')) : []
    const hasText = !!current && current.some(l => typeof l === 'string' && l.trim())
    const hasCurTs = !!currentTs && currentTs.length >= 2
    const has = hasText || hasCurTs
    const masked = (current && current.some(isMaskedLine)) || currentTsLines.some(isMaskedLine)
    if (has && !masked && (hasCurTs || !hasTs)) return 'kept'
    const next = { ...(lyrics || {}), language: lyrics && typeof lyrics.language === 'string' && lyrics.language ? lyrics.language : 'ru', text: lines.slice() }
    if (hasTs) next.timestamps = timestamps
    else if (Array.isArray(next.timestamps) && next.timestamps.length !== lines.length) delete next.timestamps
    delete body.error
    body.response = { md5: response && typeof response.md5 === 'string' ? response.md5 : 'fckcensor', credits: response ? response.credits ?? (credits || null) : credits || null, ...(response || {}), lyrics: next }
    return has ? 'replaced' : 'added'
}

/** The same on the text of an answer. @returns {{text:string|null, action:string}} `text` is null when nothing changes */
export function lyricsInText(text, payload, credits = null) {
    let body
    try {
        body = JSON.parse(text)
    } catch {
        return { text: null, action: 'none' }
    }
    const action = applyLyrics(body, payload, credits)
    return action === 'replaced' || action === 'added' ? { text: JSON.stringify(body), action } : { text: null, action: action || 'none' }
}

const XML_ENTITIES = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>' }
const decodeXml = s =>
    s.replace(/&(#x[0-9a-f]+|#\d+|amp|apos|quot|lt|gt);/gi, (m, code) => {
        const lower = code.toLowerCase()
        if (lower in XML_ENTITIES) return XML_ENTITIES[lower]
        if (lower.startsWith('#x')) {
            const n = parseInt(lower.slice(2), 16)
            return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
        }
        if (lower.startsWith('#')) {
            const n = parseInt(lower.slice(1), 10)
            return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
        }
        return m
    })

/** Parse a TTML timestamp (`19.764`, `19.764s`, `2:14.040`, `0:02:14.040`, `500ms`) into integer ms, or null. */
export function parseTtmlTime(str) {
    if (typeof str !== 'string') return null
    const s = str.trim()
    let m = /^(\d+(?:\.\d+)?)ms$/i.exec(s)
    if (m) return Math.round(Number(m[1]))
    m = /^(\d+(?:\.\d+)?)s?$/i.exec(s)
    if (m) return Math.round(Number(m[1]) * 1000)
    m = /^(?:(\d+):)?(\d{1,2}):(\d{2}(?:\.\d+)?)$/.exec(s)
    if (m) {
        const h = m[1] ? Number(m[1]) : 0
        const min = Number(m[2])
        const sec = Number(m[3])
        return Math.round((h * 3600 + min * 60 + sec) * 1000)
    }
    return null
}

/**
 * Text of a TTML lyrics file (lrc.red format) -> clean lines of the song.
 * Preserves syllable joins inside `<p>` (`<span>be</span><span>long</span>` -> `belong`) and blank lines between `<div>` stanzas.
 * @returns {string[]}
 */
export function ttmlToLines(xml) {
    if (typeof xml !== 'string' || !xml) return []
    const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(xml)
    const content = bodyMatch ? bodyMatch[1] : xml
    const divs = [...content.matchAll(/<div\b[^>]*>([\s\S]*?)<\/div>/gi)].map(m => m[1])
    const blocks = divs.length ? divs : [content]
    const lines = []
    for (const block of blocks) {
        const paras = [...block.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
        if (!paras.length) continue
        if (lines.length && lines[lines.length - 1] !== '') {
            lines.push('')
            if (lines.length >= MAX_LINES) break
        }
        for (const p of paras) {
            const s = cleanLine(decodeXml(p[1].replace(/<[^>]+>/g, '')))
            if (!s) continue
            lines.push(s)
            if (lines.length >= MAX_LINES) break
        }
        if (lines.length >= MAX_LINES) break
    }
    while (lines.length && lines[lines.length - 1] === '') lines.pop()
    return lines
}

/**
 * Text of a TTML lyrics file (lrc.red format) -> plain lines + karaoke timestamps `[{ begin, end, line }]` in milliseconds.
 * @returns {{lines:string[], timestamps:Array<{begin:number,end:number,line:string}>}}
 */
export function ttmlToSynced(xml) {
    const lines = ttmlToLines(xml)
    if (typeof xml !== 'string' || !xml) return { lines, timestamps: [] }
    const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(xml)
    const content = bodyMatch ? bodyMatch[1] : xml
    const paras = [...content.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)]
    const raw = []
    for (const p of paras) {
        const attrs = p[1] || ''
        const beginMatch = /\bbegin\s*=\s*["']([^"']+)["']/i.exec(attrs)
        const endMatch = /\bend\s*=\s*["']([^"']+)["']/i.exec(attrs)
        const begin = beginMatch ? parseTtmlTime(beginMatch[1]) : null
        const end = endMatch ? parseTtmlTime(endMatch[1]) : null
        const line = cleanLine(decodeXml(p[2].replace(/<[^>]+>/g, '')))
        if (begin === null || !line) continue
        raw.push({ begin, end, line })
        if (raw.length >= MAX_LINES) break
    }
    const timestamps = raw.map((item, i) => {
        const next = raw[i + 1]
        const end = item.end !== null && item.end > item.begin ? item.end : next && next.begin > item.begin ? next.begin : item.begin + DEFAULT_LINE_MS
        return { begin: item.begin, end, line: item.line }
    })
    return { lines, timestamps: timestamps.length >= 2 ? timestamps : [] }
}

function matchTrackMeta(itemTitle, itemArtist, itemDur, wantTitle, pattern, wantArtistFull, wantArtists, durationSec) {
    const rTitle = normTitle(itemTitle || '')
    if (!rTitle) return -1
    if (pattern ? !pattern.test(rTitle) : rTitle !== wantTitle) return -1
    const rArtistNorm = normArtist(itemArtist || '')
    if (!rArtistNorm) return -1
    const rHay = ` ${rArtistNorm} `
    const artistOk = ` ${wantArtistFull} `.includes(rHay) || wantArtists.some(a => rHay.includes(` ${a} `))
    if (!artistOk) return -1
    const rDur = Number(itemDur) > 0 ? Number(itemDur) : 0
    const diff = durationSec > 0 && rDur > 0 ? Math.abs(rDur - durationSec) : 0
    if (durationSec > 0 && rDur > 0 && diff > LYRICS_DURATION_TOLERANCE) return -1
    return diff
}

/**
 * Pick the best matching lyrics from LRCLIB `/api/search` results, preferring synced LRC over plain text.
 * @returns {{lines:string[], timestamps:Array<{begin:number,end:number,line:string}>}|null}
 */
export function pickLrclibSynced(results, title, artist, durationSec = 0) {
    if (!Array.isArray(results) || !results.length || typeof title !== 'string' || typeof artist !== 'string') return null
    const wantTitle = normTitle(title)
    const pattern = maskPattern(title)
    if (!wantTitle && !pattern) return null
    const wantArtistFull = normArtist(artist)
    const wantArtists = artist
        .split(/\s*(?:,|&|feat\.?|ft\.?|x|×)\s*/i)
        .map(normArtist)
        .filter(Boolean)
    if (!wantArtistFull && !wantArtists.length) return null
    const d = Number(durationSec) > 0 ? Number(durationSec) : 0

    let bestSynced = null
    let bestSyncedDiff = Infinity
    let bestPlain = null
    let bestPlainDiff = Infinity
    for (const r of results) {
        if (!r || typeof r !== 'object' || r.instrumental) continue
        const syncedText = typeof r.syncedLyrics === 'string' && r.syncedLyrics.trim() ? r.syncedLyrics : ''
        const plainText = typeof r.plainLyrics === 'string' && r.plainLyrics.trim() ? r.plainLyrics : ''
        if (!syncedText && !plainText) continue
        const diff = matchTrackMeta(r.trackName || r.name || '', r.artistName || '', r.duration, wantTitle, pattern, wantArtistFull, wantArtists, d)
        if (diff === -1) continue
        if (syncedText && diff < bestSyncedDiff) {
            bestSynced = syncedText
            bestSyncedDiff = diff
        } else if (!syncedText && plainText && diff < bestPlainDiff) {
            bestPlain = plainText
            bestPlainDiff = diff
        }
    }
    if (bestSynced) {
        const res = lrcToSynced(bestSynced)
        if (res.lines.length) return res
    }
    if (bestPlain) {
        const lines = lrcToLines(bestPlain)
        if (lines.length) return { lines, timestamps: [] }
    }
    return null
}

/**
 * Pick the best matching lyrics from LRCLIB `/api/search` results and turn them into clean lines.
 * @returns {string[]|null}
 */
export function pickLrclib(results, title, artist, durationSec = 0) {
    return pickLrclibSynced(results, title, artist, durationSec)?.lines || null
}

/**
 * Pick the best matching hit from lrc.red `/search.json` results.
 * @returns {{isrc:string}|null}
 */
export function pickLrcRed(hits, title, artist, durationSec = 0) {
    if (!Array.isArray(hits) || !hits.length || typeof title !== 'string' || typeof artist !== 'string') return null
    const wantTitle = normTitle(title)
    const pattern = maskPattern(title)
    if (!wantTitle && !pattern) return null
    const wantArtistFull = normArtist(artist)
    const wantArtists = artist
        .split(/\s*(?:,|&|feat\.?|ft\.?|x|×)\s*/i)
        .map(normArtist)
        .filter(Boolean)
    if (!wantArtistFull && !wantArtists.length) return null
    const d = Number(durationSec) > 0 ? Number(durationSec) : 0

    let best = null
    let bestDiff = Infinity
    for (const h of hits) {
        if (!h || typeof h !== 'object' || typeof h.isrc !== 'string' || !/^[A-Z0-9]{12}$/i.test(h.isrc)) continue
        const diff = matchTrackMeta(h.title || '', h.artist || '', h.duration, wantTitle, pattern, wantArtistFull, wantArtists, d)
        if (diff === -1) continue
        if (diff < bestDiff) {
            best = h.isrc.toUpperCase()
            bestDiff = diff
        }
    }
    return best ? { isrc: best } : null
}
