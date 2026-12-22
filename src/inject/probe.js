// Diagnostics for "the extension does not find any tracks on the real VK".
//
// Collects what the page requests and what the track objects in the answers look like, WITHOUT any values:
// only paths (hashes and numbers masked), counts and the names/types of fields. The user copies the report from the popup.
//
//  * `seen` / `result` run always and cost a Map update per request;
//  * `sniff` reads response bodies of requests we would otherwise ignore, so it is capped per page session.

import { DEFAULT_INDEX, isAudioItem, isAudioObject, playlistSlotIndexes } from '../core/audio-item.js'
import { requestParams } from '../core/insert.js'
import { paramShapes } from '../core/lyrics.js'

const MAX_ENDPOINTS = 80
const MAX_SNIFF_BYTES = 8_000_000
const MAX_VISITED = 20_000

/** `/s/v1/acmp/Ab3dEf...hash/x.mp3` -> `/s/v1/acmp/*\/x.mp3`; numbers -> `#`. Query strings never leave this function. */
export function maskPath(href) {
    try {
        const u = new URL(href, 'https://x.invalid')
        const path = u.pathname
            .split('/')
            .map(seg => (/^\d+$/.test(seg) ? '#' : seg.length >= 16 && /[a-z]/i.test(seg) && /\d/.test(seg) && !seg.includes('.') ? '*' : seg.replace(/\d{6,}/g, '#')))
            .join('/')
        const act = u.searchParams.get('act')
        return `${u.hostname}${path}${act && /^[\w-]{1,30}$/.test(act) ? `?act=${act}` : ''}`
    } catch {
        return 'unparsable-url'
    }
}

const typeOf = v => (v === null ? 'null' : Array.isArray(v) ? `array(${v.length})` : typeof v)

export function urlKind(v) {
    if (typeof v !== 'string') return typeOf(v)
    if (v === '') return 'empty'
    if (/audio_api_unavailable/.test(v)) return 'audio_api_unavailable' // VK's placeholder that its own player decodes
    if (/\.m3u8(\?|$)/i.test(v)) return 'm3u8'
    if (/\.mp3(\?|$)/i.test(v)) return 'mp3'
    return /^https?:/i.test(v) ? 'https-other' : 'other'
}

const maskHost = h => String(h).replace(/\d+/g, '#')

/**
 * Structure of a response WITHOUT values: field names, types, and for address-like strings only their kind and masked host.
 * `literals` keeps short plain words (format names such as "hls") — used only for stream descriptions, never for titles.
 */
export function shapeOf(v, depth = 0, literals = false) {
    if (typeof v === 'string') {
        const kind = urlKind(v)
        if (kind === 'https-other' || kind === 'm3u8' || kind === 'mp3') {
            try {
                const u = new URL(v)
                const ext = (u.pathname.match(/\.([a-z0-9]{2,5})$/i) || [])[1]
                return `${kind}@${maskHost(u.hostname)}${ext && kind === 'https-other' ? ` .${ext.toLowerCase()}` : ''}`
            } catch {
                return kind
            }
        }
        if (/^blob:/i.test(v)) return 'blob'
        if (kind === 'empty' || kind === 'audio_api_unavailable') return kind
        return literals && /^[a-z0-9_.\-/+]{1,16}$/i.test(v) ? `"${v}"` : 'string'
    }
    if (v === null || typeof v !== 'object') return typeOf(v)
    if (depth >= 8) return Array.isArray(v) ? `array(${v.length})` : 'object'
    if (Array.isArray(v)) {
        // lists of records: one example is enough; tuples (VK's al_* answers) differ per position
        if (v.length > 1 && v[0] !== null && typeof v[0] === 'object' && !Array.isArray(v[0])) return [`×${v.length}`, shapeOf(v[0], depth + 1, literals)]
        // positional items (the old al_audio.php track arrays, 30+ slots): every slot matters, the position is the meaning
        return [`×${v.length}`, ...v.slice(0, v.length <= 40 ? 40 : 4).map(x => shapeOf(x, depth + 1, literals))]
    }
    const out = {}
    for (const k of Object.keys(v).slice(0, 40)) out[k] = shapeOf(v[k], depth + 1, literals)
    return out
}

/** Catalog answers (artist pages, albums, VK Mix) list their parts as `blocks`: what kinds exist and which fields each carries. Names and types only. */
function describeBlocks(root) {
    const kinds = new Map()
    const stack = [root]
    let visited = 0
    while (stack.length && visited++ < 4000) {
        const v = stack.pop()
        if (v === null || typeof v !== 'object') continue
        if (!Array.isArray(v) && Array.isArray(v.blocks)) {
            for (const b of v.blocks.slice(0, 60)) {
                if (!b || typeof b !== 'object') continue
                const key = `${typeof b.data_type === 'string' ? b.data_type : '?'}/${b.layout && typeof b.layout.name === 'string' ? b.layout.name : '?'}`
                if (kinds.has(key) || kinds.size >= 14) continue
                const fields = Object.entries(b).map(([k, x]) => {
                    if (/_ids$/.test(k) && Array.isArray(x)) {
                        const first = x.find(y => typeof y === 'string')
                        return `${k}[×${x.length}${first ? ` e.g. ${first.replace(/\d+/g, '#').replace(/[a-z]+/gi, 'a')}` : ''}]`
                    }
                    return `${k}:${typeOf(x)}`
                })
                kinds.set(key, fields.join(' '))
            }
        }
        for (const x of Array.isArray(v) ? v : Object.values(v)) stack.push(x)
    }
    if (!kinds.size) return null
    return [...kinds].map(([k, f]) => `${k} { ${f} }`).join(' | ').slice(0, 3500)
}

/** The first `audio_streams` array anywhere in a parsed answer (the new player's list of ways to play a track). */
function findStreams(root) {
    const stack = [root]
    let visited = 0
    while (stack.length && visited++ < 5000) {
        const v = stack.pop()
        if (v === null || typeof v !== 'object') continue
        if (!Array.isArray(v) && Array.isArray(v.audio_streams)) return v.audio_streams
        for (const x of Array.isArray(v) ? v : Object.values(v)) stack.push(x)
    }
    return null
}


/** Same artist and a similar length in the list, under whatever title: tells whether a grey track is in the list with another name. */
function nearTracks(names, sample) {
    const artist = String(sample.artist || '').split(/\s*(?:,|&|feat\.?)\s*/i)[0]
    const list = names.forArtist(artist)
    if (!list.length) return { total: 0, near: [] }
    const near = list
        .filter(t => !(sample.durationSec > 0 && t.durationSec > 0) || Math.abs(t.durationSec - sample.durationSec) <= 15)
        .sort((a, b) => Math.abs(a.durationSec - sample.durationSec) - Math.abs(b.durationSec - sample.durationSec))
        .slice(0, 4)
        .map(t => ({ title: t.title.slice(0, 80), durationSec: t.durationSec }))
    return { total: list.length, near }
}

/** How the page draws a row with a given title: tag + classes and, only when unusual, opacity / filter / color of the element and its ancestors. */
function describeRow(win, title) {
    const doc = win.document
    if (!doc || !doc.body || typeof win.getComputedStyle !== 'function') return null
    const walker = doc.createTreeWalker(doc.body, 4 /* NodeFilter.SHOW_TEXT */)
    let node
    let steps = 0
    while ((node = walker.nextNode()) && steps++ < 20000) {
        if (node.nodeValue && node.nodeValue.trim() === title && node.parentElement) {
            const parts = []
            for (let el = node.parentElement, i = 0; el && i < 10; el = el.parentElement, i++) {
                const cs = win.getComputedStyle(el)
                const classes = String(el.getAttribute('class') || '').split(/\s+/).filter(Boolean).slice(0, 4).join('.').slice(0, 90)
                const extra = []
                if (cs.opacity && cs.opacity !== '1') extra.push(`opacity=${cs.opacity}`)
                if (cs.filter && cs.filter !== 'none') extra.push(`filter=${cs.filter.slice(0, 40)}`)
                if (i === 0 && cs.color) extra.push(`color=${cs.color}`)
                const attrs = ['aria-disabled', 'disabled', 'data-restricted'].filter(a => el.hasAttribute && el.hasAttribute(a)).map(a => `[${a}]`).join('')
                parts.push(`${el.tagName.toLowerCase()}${classes ? `.${classes}` : ''}${attrs}${extra.length ? ` {${extra.join(' ')}}` : ''}`)
            }
            // the picture of this row: which host it comes from and whether it loaded (no addresses, only host and size)
            const pics = []
            let rowEl = node.parentElement
            for (let i = 0; i < 10 && rowEl.parentElement && !rowEl.querySelector('img, [style*="background-image"]'); i++) rowEl = rowEl.parentElement
            const hostOf = u => {
                try {
                    return new URL(u, win.location.href).hostname.replace(/\d+/g, '#')
                } catch {
                    return '?'
                }
            }
            for (const el of [...rowEl.querySelectorAll('img, [style*="background-image"]')].slice(0, 3)) {
                if (el.tagName === 'IMG') pics.push(`img ${hostOf(el.currentSrc || el.src || '')} ${el.naturalWidth || 0}x${el.naturalHeight || 0}`)
                else {
                    const m = /url\(["']?([^"')]+)/.exec(el.getAttribute('style') || '')
                    pics.push(`bg ${m ? hostOf(m[1]) : '?'}`)
                }
            }
            return parts.join(' < ') + (pics.length ? ` || обложка: ${pics.join('; ')}` : ' || обложка: нет элемента с картинкой')
        }
    }
    return null
}

const looksAudio = o =>
    o !== null && typeof o === 'object' && !Array.isArray(o) && typeof o.title === 'string' && (typeof o.artist === 'string' || Array.isArray(o.main_artists) || typeof o.performer === 'string')

/** Look for track-like things anywhere in a parsed value. Returns counts and the field layout of the first examples. */
export function sniffValue(root, ix = DEFAULT_INDEX) {
    const out = { objects: 0, accepted: 0, arrays: 0, sampleKeys: null, sampleUrl: null, rejectedKeys: null, urlBearing: 0, urlKeys: null }
    const stack = [root]
    let visited = 0
    while (stack.length && visited++ < MAX_VISITED) {
        const v = stack.pop()
        if (v === null || typeof v !== 'object') continue
        if (Array.isArray(v)) {
            if (isAudioItem(v, ix)) {
                out.arrays++
                continue
            }
            for (let i = v.length - 1; i >= 0; i--) stack.push(v[i])
            continue
        }
        if (typeof v.url === 'string' && /vkuseraudio|\.m3u8|\.mp3|audio_api_unavailable/.test(v.url) && !looksAudio(v)) {
            out.urlBearing++
            out.urlKeys ??= { ...Object.fromEntries(Object.entries(v).slice(0, 30).map(([k, x]) => [k, typeOf(x)])), '(url)': urlKind(v.url) }
        }
        if (looksAudio(v)) {
            out.objects++
            const keys = Object.fromEntries(Object.entries(v).slice(0, 60).map(([k, x]) => [k, typeOf(x)]))
            if (isAudioObject(v)) {
                out.accepted++
                out.sampleKeys ??= keys
                out.sampleUrl ??= urlKind(v.url)
            } else out.rejectedKeys ??= keys
        }
        for (const k in v) stack.push(v[k])
    }
    return out
}

export function createProbe({ state, win = window }) {
    const endpoints = new Map()
    const foreign = new Map()
    const timeline = []
    const media = []
    const patchedSamples = new Map()
    let mediaWatched = false
    const injectedUrls = new Set() // object URLs the extension put into track items
    const blobKinds = { mediaSource: 0, blob: 0 } // what the PAGE itself turns into object URLs
    const foreignKinds = new Map()
    // The page's content security policy can refuse pictures or audio from other hosts: count what it refused (host and directive only).
    const blocked = new Map()
    try {
        win.addEventListener?.('securitypolicyviolation', e => {
            let host = ''
            try {
                host = new URL(e.blockedURI).hostname
            } catch {
                host = String(e.blockedURI || '').slice(0, 20)
            }
            const key = `${host.replace(/\d+/g, '#')} (${String(e.effectiveDirective || e.violatedDirective || '').split(' ')[0]})`
            if (blocked.size < 20 || blocked.has(key)) blocked.set(key, (blocked.get(key) || 0) + 1)
        })
    } catch {
        /* no events in this environment */
    }
    const now = () => Math.round((win.performance?.now?.() ?? 0) / 100) / 10
    const note = text => {
        timeline.push(`${now()} ${text}`)
        if (timeline.length > 60) timeline.shift()
    }
    // Diagnostic mode: how do tracks that VK greys out differ from normal ones? Field names and number/boolean values only.
    //   noUrl    served without an address
    //   noCover  with an address but without a cover (VK draws a plain pastel square for those)
    const newGroup = () => ({ n: 0, matched: 0, keys: new Map(), samples: [] })
    const groups = { noUrl: newGroup(), noCover: newGroup(), ok: newGroup() }
    let insertedTotal = 0
    const masked = [] // titles VK shows with asterisks: were they restored?
    const insertNotes = new Map() // answers where adding tracks was considered: path -> what came of it
    const fakeRequests = new Map() // requests that mention an added track: path -> count
    const hlsSlots = new Map() // slot index -> masked shape of a playlist address inside a positional track
    const arrayMisses = new Map() // positional tracks not matched although their artist is in the list
    const answers = new Map() // requests about added releases / tracks: method and parameter shape -> what was done
    // Do pictures load? VK's player may ask for them in the «cross-origin» way, which some hosts refuse: both ways are tried once.
    const coverHosts = new Map() // host -> { plain, cors }
    const brokenImages = new Map() // «host (crossorigin)» -> count
    const hostOf = address => {
        try {
            return new URL(address, win.location?.href).hostname.replace(/\d+/g, '#')
        } catch {
            return ''
        }
    }
    try {
        win.document?.addEventListener(
            'error',
            e => {
                const el = e.target
                if (!el || el.tagName !== 'IMG') return
                const key = `${hostOf(el.currentSrc || el.src)}${el.crossOrigin != null ? ' (crossorigin)' : ''}`
                if (brokenImages.size < 12 || brokenImages.has(key)) brokenImages.set(key, (brokenImages.get(key) || 0) + 1)
            },
            true,
        )
    } catch {
        /* no document in this environment */
    }
    const lyricNotes = new Map() // requests for lyrics: what the request looked like and what became of it
    const nameMisses = new Map() // VK items whose TITLE is in the name list but that were not accepted: why?

    const entry = key => {
        let e = endpoints.get(key)
        if (!e && endpoints.size < MAX_ENDPOINTS) {
            e = { n: 0, parsed: 0, found: 0, patched: 0, bytes: 0, read: false }
            endpoints.set(key, e)
        }
        return e
    }

    return {
        /** A request to VK (or same origin) was started. `read` says whether its body is parsed for tracks. */
        seen(href, read) {
            const e = entry(maskPath(href))
            if (!e) return
            e.n++
            e.read = e.read || read
            note(maskPath(href))
        },
        /** Diagnostic mode: which API methods does a request carry (execute / batch.call hide them in the body)? Names only, never values. */
        body(href, body) {
            const e = entry(maskPath(href))
            if (!e || body == null) return
            let text = typeof body === 'string' ? body : typeof body.toString === 'function' && body instanceof win.URLSearchParams ? body.toString() : ''
            if (!text || text.length > 400_000) return
            try {
                text = decodeURIComponent(text.replace(/\+/g, ' '))
            } catch {
                /* keep the raw text */
            }
            const methods = (e.methods ??= [])
            for (const m of text.matchAll(/(?:"method"\s*:\s*"|API\.|method=)([a-zA-Z]+\.[a-zA-Z]+)/g)) {
                if (methods.length < 25 && !methods.includes(m[1])) methods.push(m[1])
            }
        },
        /** A cover was put on a track: see once per host whether the page can load such pictures. */
        cover(address) {
            const host = hostOf(address)
            if (!host || coverHosts.has(host) || coverHosts.size >= 6 || typeof win.Image !== 'function') return
            const result = { plain: 'ждём', cors: 'ждём' }
            coverHosts.set(host, result)
            for (const [name, mode] of [['plain', null], ['cors', 'anonymous']]) {
                const image = new win.Image()
                if (mode) image.crossOrigin = mode
                image.onload = () => (result[name] = 'загрузилась')
                image.onerror = () => (result[name] = 'НЕ загрузилась')
                image.src = address
            }
        },
        /** Tracks added to an artist list. */
        inserted(n) {
            insertedTotal += n
        },
        /** Adding tracks to an answer was considered: the outcome (added N, or why not). */
        insertNote(href, text, kind) {
            const k = maskPath(href) + (kind ? ` (${kind})` : '')
            if (insertNotes.size < 12 || insertNotes.has(k)) insertNotes.set(k, text)
        },
        /** A request about something added: answered here, or left to VK because the method is not known. */
        answered(method, params, done) {
            const k = `${method} ${paramShapes(params)} -> ${done ? 'отвечено' : 'не умею отвечать'}`
            if (answers.size < 20 || answers.has(k)) answers.set(k, (answers.get(k) || 0) + 1)
        },
        /** A request for the lyrics of a track (parameter names and the shape of their values only). */
        lyrics(note) {
            const k = `${note.params} | ${note.action}`
            const old = lyricNotes.get(k)
            if (old) old.n++
            else if (lyricNotes.size < 10) lyricNotes.set(k, { ...note, n: 1 })
        },
        /** A request that mentions an added track (the player asked VK about one): path only. */
        fake(href, body) {
            // which request VK makes for an added track or release: the path, the methods of a batch and the SHAPE of the parameters
            const text = typeof body === 'string' ? body : body && typeof body.toString === 'function' && Object.prototype.toString.call(body) === '[object URLSearchParams]' ? body.toString() : ''
            const methods = [...new Set([...text.matchAll(/(?:"|%22)method(?:"|%22)(?::|%3A)(?:"|%22)([A-Za-z]+\.[A-Za-z]+)/g)].map(m => m[1]))].slice(0, 8)
            const k = [maskPath(href), methods.length ? `[${methods.join(', ')}]` : '', paramShapes(requestParams(href, text))].filter(Boolean).join(' ')
            if (fakeRequests.size < 20 || fakeRequests.has(k)) fakeRequests.set(k, (fakeRequests.get(k) || 0) + 1)
        },
        /** A title VK masks with asterisks (track or album): note it and whether the list gave the real one back. */
        maskedTitle(kind, title, artist, durationSec, restored) {
            if (masked.length >= 14 || typeof title !== 'string') return
            if (masked.some(m => m.kind === kind && m.title === title && m.artist === artist)) return
            masked.push({ kind, title: title.slice(0, 120), artist: String(artist ?? '').slice(0, 120), durationSec: Number(durationSec) || 0, restored: !!restored })
        },
        object(o, matched) {
            try {
                if (typeof o.title === 'string' && o.title.includes('*')) this.maskedTitle('трек', o.title, o.artist, o.duration, matched)
                const g = o.url === '' || o.url === undefined || o.url === null ? groups.noUrl : !o.thumb ? groups.noCover : groups.ok
                if (g.n >= 500) return
                g.n++
                if (matched) g.matched++
                if (g.samples.length < (g === groups.ok ? 3 : 12) && typeof o.title === 'string') {
                    g.samples.push({ title: o.title.slice(0, 120), artist: String(o.artist ?? '').slice(0, 120), durationSec: Number(o.duration) || 0, flag: o.content_restricted ?? null, matched: !!matched })
                }
                for (const [k, v] of Object.entries(o)) {
                    let e = g.keys.get(k)
                    if (!e) {
                        if (g.keys.size >= 80) continue
                        e = { n: 0, types: new Set(), vals: new Set() }
                        g.keys.set(k, e)
                    }
                    e.n++
                    e.types.add(typeOf(v))
                    if ((typeof v === 'number' || typeof v === 'boolean') && e.vals.size < 6) e.vals.add(String(v))
                }
            } catch {
                /* diagnostics must never break the page */
            }
        },
        /** The engine changed an item: remember which fields and what kind of address it had before and after. */
        patched(key, fields, urlBefore, urlAfter) {
            if (typeof urlAfter === 'string' && urlAfter.startsWith('blob:') && injectedUrls.size < 50) injectedUrls.add(urlAfter)
            if (patchedSamples.size < 10 && !patchedSamples.has(key)) patchedSamples.set(key, { key, fields, urlBefore: urlKind(urlBefore), urlAfter: urlKind(urlAfter) })
        },
        /** Diagnostic mode: note what the page's media elements are asked to play and whether they fail. */
        watchMedia() {
            if (mediaWatched || !win.HTMLMediaElement) return
            mediaWatched = true
            const proto = win.HTMLMediaElement.prototype
            const original = proto.play
            proto.play = function (...args) {
                try {
                    if (media.length < 12) {
                        const src = this.currentSrc || this.src || ''
                        let from = ''
                        if (src.startsWith('blob:')) from = injectedUrls.has(src) ? 'ЭТО НАШ ФАЙЛ' : 'blob страницы (обычно MediaSource/hls.js)'
                        const item = { tag: this.tagName.toLowerCase(), src: src.startsWith('blob:') ? 'blob:' : src ? maskPath(src) : this.srcObject ? 'srcObject' : 'без src', from }
                        media.push(item)
                        this.addEventListener('error', () => (item.error = this.error ? this.error.code : '?'), { once: true })
                        this.addEventListener('loadedmetadata', () => (item.durationSec = Math.round(this.duration || 0)), { once: true })
                    }
                } catch {
                    /* diagnostics must never break playback */
                }
                return original.apply(this, args)
            }
            const URLCtor = win.URL
            const createObjectURL = URLCtor && URLCtor.createObjectURL
            if (typeof createObjectURL === 'function') {
                URLCtor.createObjectURL = function (obj) {
                    try {
                        if (win.MediaSource && obj instanceof win.MediaSource) blobKinds.mediaSource++
                        else blobKinds.blob++
                    } catch {
                        /* ignore */
                    }
                    return createObjectURL.apply(this, arguments)
                }
            }
        },
        /** Diagnostic mode: structure (names and types only) of a response we parsed. */
        shape(href, text) {
            const e = entry(maskPath(href))
            if (!e || typeof text !== 'string' || text.length > MAX_SNIFF_BYTES) return
            e.shapeTries = (e.shapeTries || 0) + 1
            if (e.shapeTries > 12 || (e.shapes || []).length >= 4) return // a few DIFFERENT answers per endpoint (artist page: main, releases, ...)
            try {
                const value = JSON.parse(text.replace(/^\s*<!--/, '').replace(/^<!json>/, ''))
                const blocks = describeBlocks(value)
                const hasItems = Array.isArray(value?.payload?.[1]?.[0]) ? `|n=${value.payload[1][0].length > 0 ? 1 : 0}` : ''
                const signature = `${Object.keys(value && typeof value === 'object' ? value.response || value : {}).slice(0, 30).join(',')}|${blocks || ''}${hasItems}`.slice(0, 600)
                e.sigs ??= []
                if (e.sigs.includes(signature)) return
                e.sigs.push(signature)
                const out = JSON.stringify(shapeOf(value))
                const shape = out.length > 4500 ? `${out.slice(0, 4500)}…` : out
                ;(e.shapes ??= []).push({ shape, blocks })
                if (!e.shape) {
                    e.shape = shape
                    if (blocks) e.blocks = blocks
                }
                const streams = !e.streams && findStreams(value)
                if (streams) {
                    const counts = new Map()
                    for (const x of streams.slice(0, 20)) {
                        const k = JSON.stringify(shapeOf(x, 0, true))
                        counts.set(k, (counts.get(k) || 0) + 1)
                    }
                    e.streams = [...counts].map(([k, n]) => `×${n} ${k}`).join(' | ').slice(0, 2500)
                }
            } catch {
                /* not JSON */
            }
        },
        /** A request to some other host (counted by host only). */
        foreign(host, href) {
            if (foreign.size < 30 || foreign.has(host)) foreign.set(host, (foreign.get(host) || 0) + 1)
            if (href && /audio|media|mycdn|vkuser/i.test(host)) note(`(чужой хост) ${maskPath(href)}`)
            if (href) {
                try {
                    const ext = (new URL(href).pathname.match(/\.([a-z0-9]{2,5})$/i) || [])[1] || 'без расширения'
                    const k = `${maskHost(host)} .${ext.toLowerCase()}`
                    if (foreignKinds.size < 30 || foreignKinds.has(k)) foreignKinds.set(k, (foreignKinds.get(k) || 0) + 1)
                } catch {
                    /* ignore */
                }
            }
        },
        /** Result of the engine for a body we did read. */
        result(href, foundDelta, patchedDelta, bytes) {
            const e = entry(maskPath(href))
            if (!e) return
            e.parsed++
            e.found += foundDelta
            e.patched += patchedDelta
            e.bytes = Math.max(e.bytes, bytes || 0)
        },
        /** Diagnostic mode: look inside a body regardless of the URL filter. Accepts text or an already parsed value. */
        sniff(href, body) {
            const e = entry(maskPath(href))
            if (!e || (e.sniff && (e.sniff.objects || e.sniff.arrays || e.sniff.urlBearing))) return
            try {
                let value = body
                if (typeof body === 'string') {
                    if (body.length > MAX_SNIFF_BYTES || !(body.includes('"title"') || /audio_api_unavailable|\.m3u8|vkuseraudio/.test(body))) return
                    value = JSON.parse(body.replace(/^\s*<!--/, '').replace(/^<!json>/, ''))
                }
                const s = sniffValue(value, state.ix)
                e.sniff = s.objects || s.arrays || s.urlBearing ? s : { objects: 0, accepted: 0, arrays: 0, urlBearing: 0 }
                e.bytes = Math.max(e.bytes, typeof body === 'string' ? body.length : 0)
            } catch {
                /* not JSON: nothing to report */
            }
        },
        /** Diagnostic mode: a VK item was looked up by name and not matched. Only items whose title is in the list are kept. */
        nameMiss(title, artist, duration) {
            const names = state.names
            if (!names || nameMisses.size >= 20 || typeof title !== 'string') return
            const why = names.explain(title)
            if (!why) return
            const key = `${title}\u0000${artist}`
            if (!nameMisses.has(key)) nameMisses.set(key, { vk: { title: title.slice(0, 120), artist: String(artist).slice(0, 120), durationSec: Number(duration) || 0 }, list: why })
        },
        /**
         * Positional tracks (reload_audios, the answer the player plays from): the shape of their playlist slots, and the ones NOT matched
         * although the list knows their artist (title and length are those of the user's own track list, only these few are kept).
         */
        arrayItem(item, ix, matched) {
            try {
                for (const i of playlistSlotIndexes(item, ix)) {
                    // the addresses carry the person's IP address and keys: only the frame around them is kept
                    if (!hlsSlots.has(i)) hlsSlots.set(i, String(item[i]).replace(/https?:(?:\\?\/){2}[^"'\s]*/g, '<адрес>').replace(/\d+/g, '#').replace(/[A-Za-z0-9_-]{8,}/g, '*').slice(0, 90))
                }
                const names = state.names
                if (matched || !names || typeof names.forArtist !== 'function' || arrayMisses.size >= 12) return
                const artist = String(item[ix.artist]).replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim()
                const sample = { artist, durationSec: Number(item[ix.duration]) || 0 }
                const near = nearTracks(names, sample)
                if (!near.total) return
                const key = `${item[ix.title]}\u0000${artist}`
                if (!arrayMisses.has(key)) arrayMisses.set(key, { title: String(item[ix.title]).slice(0, 100), artist: artist.slice(0, 100), durationSec: sample.durationSec, near })
            } catch {
                /* diagnostics never break the page */
            }
        },
        snapshot() {
            const describe = e => `${[...e.types].join('/')}${e.vals.size ? `=${[...e.vals].sort().join(',')}` : ''}`
            const restricted = []
            for (const [name, g] of [['без адреса звука', groups.noUrl], ['без обложки', groups.noCover]]) {
                if (!g.n) continue
                const onlyBad = []
                const onlyOk = []
                const differ = []
                for (const [k, e] of g.keys) {
                    const other = groups.ok.keys.get(k)
                    if (!other) onlyBad.push(`${k}(${describe(e)})`)
                    else if (describe(e) !== describe(other)) differ.push(`${k}: эти ${describe(e)} | обычные ${describe(other)}`)
                }
                for (const [k, e] of groups.ok.keys) if (!g.keys.has(k)) onlyOk.push(`${k}(${describe(e)})`)
                restricted.push({ name, n: g.n, matched: g.matched, ok: groups.ok.n, samples: g.samples.map(x => ({ ...x, list: state.names ? state.names.explain(x.title) : undefined, near: state.names && typeof state.names.forArtist === 'function' && !x.matched ? nearTracks(state.names, x) : undefined })), onlyBad: onlyBad.slice(0, 40), onlyOk: onlyOk.slice(0, 40), differ: differ.slice(0, 30) })
            }
            const resources = []
            try {
                for (const r of win.performance.getEntriesByType('resource')) {
                    if (/\.(?:mp3|m3u8|aac|ogg|m4a|ts)(?:\?|$)/i.test(r.name) || r.initiatorType === 'audio' || /audio|media/i.test(new URL(r.name).hostname)) {
                        resources.push(`${r.initiatorType}: ${maskPath(r.name)}`)
                        if (resources.length >= 25) break
                    }
                }
            } catch {
                /* performance entries are optional */
            }
            const rows = win.document ? [...win.document.querySelectorAll('[data-audio]')] : []
            const audioEls = win.document ? [...win.document.querySelectorAll('audio')] : []
            return {
                page: `${win.location.hostname}${maskPath(win.location.href).replace(/^[^/]*/, '')}`,
                state: { enabled: state.enabled, patches: state.patches.size, names: state.names ? state.names.size : 0, jsonPattern: state.jsonRe.source },
                dataAudioElements: rows.length,
                audioElements: audioEls.map(a => (a.currentSrc ? `${a.currentSrc.split(':')[0]}: ${maskPath(a.currentSrc)}` : 'no src')).slice(0, 5),
                mediaRequests: resources,
                endpoints: [...endpoints].map(([path, e]) => ({ path, ...e })),
                foreignHosts: Object.fromEntries(foreign),
                foreignKinds: Object.fromEntries(foreignKinds),
                objectUrls: { ...blobKinds },
                masked: masked.map(m => {
                    const names = state.names
                    const first = m.title.trim().charAt(0).toLowerCase()
                    const same = names && typeof names.forArtist === 'function' ? names.forArtist(m.artist.split(/,| feat/)[0]).filter(t => t.title.trim().charAt(0).toLowerCase() === first) : []
                    return { ...m, sameLetter: same.slice(0, 4).map(t => ({ title: t.title.slice(0, 80), album: String(t.album || '').slice(0, 80), durationSec: t.durationSec })) }
                }),
                blockedByPolicy: Object.fromEntries(blocked),
                nameMisses: [...nameMisses.values()],
                hlsSlots: Object.fromEntries(hlsSlots),
                arrayMisses: [...arrayMisses.values()],
                timeline: [...timeline],
                media: [...media],
                patchedSamples: [...patchedSamples.values()],
                restricted: restricted.length ? restricted : null,
                rows: (() => {
                    const out = []
                    try {
                        for (const [label, list] of [['серый', groups.noUrl.samples.slice(0, 2)], ['обычный', groups.ok.samples.slice(0, 2)]]) {
                            for (const x of list) {
                                const d = describeRow(win, x.title)
                                if (d) out.push(`${label} «${x.title}»: ${d}`)
                            }
                        }
                    } catch {
                        /* diagnostics only */
                    }
                    return out
                })(),
                inserted: insertedTotal,
                insertNotes: Object.fromEntries(insertNotes),
                fakeRequests: Object.fromEntries(fakeRequests),
                lyrics: [...lyricNotes.values()],
                answers: Object.fromEntries(answers),
                covers: Object.fromEntries(coverHosts),
                brokenImages: Object.fromEntries(brokenImages),
                player: (() => {
                    let current = null
                    let cur14Parts = 0
                    let audioObj = null
                    let fckCoverApplied = 0
                    const dom = []
                    let cur = null
                    try {
                        cur = win.getAudioPlayer?.()?.getCurrentAudio?.()
                        if (cur && typeof cur === 'object') {
                            const s = JSON.stringify(shapeOf(cur))
                            current = s.length > 1200 ? `${s.slice(0, 1200)}…` : s
                            cur14Parts = typeof cur[14] === 'string' && cur[14] ? cur[14].split(',').filter(Boolean).length : 0
                            try {
                                const o = win.AudioUtils?.audioTupleToAudioObject?.(cur)
                                if (o && typeof o === 'object') {
                                    audioObj = { coverUrl_s: urlKind(o.coverUrl_s), coverUrl_p: urlKind(o.coverUrl_p), hasThumb: !!o.thumb }
                                }
                            } catch {
                                /* ignore */
                            }
                        }
                    } catch {
                        /* ignore */
                    }
                    try {
                        fckCoverApplied = win.document?.querySelectorAll?.('[data-fck-cover]')?.length || 0
                        const seenEls = new Set()
                        const sel = '.top_audio_player_img, .audio_page_player_cover, [class*="AudioPlayer"] img, [class*="audio_player"] img'
                        for (const el of win.document?.querySelectorAll(sel) || []) {
                            if (seenEls.has(el) || dom.length >= 4) continue
                            seenEls.add(el)
                            const cls = String(el.getAttribute('class') || '').split(/\s+/).filter(Boolean).slice(0, 3).join('.').slice(0, 60)
                            if (el.tagName === 'IMG') {
                                const h = hostOf(el.currentSrc || el.src || '')
                                dom.push(`img${cls ? `.${cls}` : ''}: ${h || 'без src'} ${el.naturalWidth || 0}x${el.naturalHeight || 0}`)
                            } else {
                                const m = /url\(["']?([^"')]+)/.exec(el.getAttribute('style') || '')
                                const h = m ? hostOf(m[1]) : ''
                                dom.push(`${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}: bg ${h || 'нет'}`)
                            }
                        }
                        if (Array.isArray(cur) && typeof cur[3] === 'string' && cur[3]) {
                            const rowDesc = describeRow(win, cur[3])
                            if (rowDesc) dom.push(`row: ${rowDesc}`)
                        }
                    } catch {
                        /* ignore */
                    }
                    return current || dom.length || fckCoverApplied ? { current, cur14Parts, audioObj, fckCoverApplied, dom } : null
                })(),
            }
        },
    }
}
