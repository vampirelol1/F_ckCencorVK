// Matching tracks by NAME ("artist - title") instead of by VK id.
//
// Why: the community list of the original addon is keyed by Yandex Music ids, VK has its own ids. The only thing both
// services share is what a human sees: the artist and the title. So for such lists the extension resolves the Yandex
// ids to names once (see background/names.js), and afterwards recognises the same song on VK by its name.
//
// Matching is deliberately strict, because a wrong match plays the wrong song:
//   * the normalised title must be EQUAL (not "contains");
//   * at least one listed artist must appear in VK's artist string as whole words;
//   * when both durations are known they must agree (so a remix / "slowed" version does not get the original's audio).

import { safeUrl } from './list.js'

/** Allowed difference between VK's duration and the listed one, in seconds. */
export const DURATION_TOLERANCE = 6

// "(feat. X)", "[prod. Y]", "(при уч. Z)" are credits, not part of the title.
const BRACKET_CREDIT = /[(\[]\s*(?:feat\.?|ft\.?|featuring|prod\.?|при уч\.?|при участии|с уч\.?)[^)\]]*[)\]]/giu
const TAIL_CREDIT = /\s(?:feat|ft)\.?\s.*$/iu
const NON_WORD = /[^\p{L}\p{N}]+/gu

/** Unicode-composed (VK sometimes writes «й» as «и» + a combining mark, which would otherwise split the word), lower case, ё -> е, credits removed, everything that is not a letter or digit collapsed to single spaces. */
export function normTitle(value) {
    if (typeof value !== 'string') return ''
    return value.normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(BRACKET_CREDIT, ' ').replace(TAIL_CREDIT, ' ').replace(NON_WORD, ' ').trim()
}

export function normArtist(value) {
    if (typeof value !== 'string') return ''
    return value.normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(NON_WORD, ' ').trim()
}

/** «host/path/%%» (the way Yandex and the list write covers) -> a 400x400 https address, or '' when it is not usable. */
export function coverAddress(uri) {
    if (typeof uri !== 'string' || !uri || uri.length > 400) return ''
    const full = /^[a-z][a-z0-9+.-]*:/i.test(uri) ? uri : `https://${uri}`
    return safeUrl(full.split('%%').join('400x400')) || ''
}

const SLOW_COVER_HOST = /(?:^|\.)genius\.com$/i
function pickCover(listCover, yandexCover) {
    const a = coverAddress(listCover)
    const b = coverAddress(yandexCover)
    if (!a) return b
    if (!b) return a
    try {
        if (SLOW_COVER_HOST.test(new URL(a).hostname)) return b
    } catch {
        /* ignore */
    }
    return a
}

/**
 * VK hides profanity in titles with asterisks («ты у*****сь головой», «О***** Круг»). The real title is known from the list,
 * so a masked title is turned into a pattern: every run of asterisks stands for one or more letters. null when it is not masked
 * (or when so little is left that the pattern would fit anything).
 */
export function maskPattern(title) {
    if (typeof title !== 'string' || !title.includes('*')) return null
    const clean = title.normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(BRACKET_CREDIT, ' ').replace(TAIL_CREDIT, ' ')
    const parts = clean.split(/\*+/)
    if (parts.join('').replace(NON_WORD, '').length < 2) return null
    const source = parts.map(p => p.replace(NON_WORD, ' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\p{L}\\p{N}]+').replace(/ +/g, ' ').trim()
    try {
        return new RegExp(`^${source}$`, 'u')
    } catch {
        return null
    }
}

/** A VK track that is a stub (a second long) says nothing about the length of the real one. */
const GENERIC_ALBUM_ARTISTS = new Set(['various artists', 'сборник', 'va', 'various'])
const ALIAS_MAP = {
    'фейс': 'face',
    'оксимирон': 'oxxxymiron',
    'окси': 'oxxxymiron',
    'моргенштерн': 'morgenshtern',
    'морген': 'morgenshtern',
    'нойз мс': 'noize mc',
    'нойз': 'noize mc',
    'айспик': 'ic3peak',
    'каста': 'каста',
    'скриптонит': 'скриптонит',
}
const RU_TO_LAT = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
    к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
    х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
}
function ruToLat(text) {
    let out = ''
    for (const ch of text) out += ch in RU_TO_LAT ? RU_TO_LAT[ch] : ch
    return out
}
function queryVariants(raw) {
    const q = normArtist(raw)
    if (q.length < 2) return []
    const set = new Set([q])
    if (ALIAS_MAP[q]) set.add(ALIAS_MAP[q])
    if (/[а-яё]/i.test(q) && q.length >= 3) {
        const lat = ruToLat(q)
        if (lat && lat !== q) set.add(lat)
    }
    return [...set]
}
const STUB_SECONDS = 3

const unique = list => [...new Set(list.filter(Boolean))]

/**
 * Turn "candidates" (tracks with an audio file) and the resolved names into flat entries.
 * candidate: { id, url, durationSec?, title?, artists?: string[] }   (title/artists = what the list itself says)
 * names:     { [id]: { t: string, a: string[], d?: number } }         (what Yandex Music says)
 * entry:     { t: normalisedTitle, a: normalisedArtists[], d: seconds|0, u: url, T: title as written, A: artists as written[] }
 *             (T / A are only used to show a track that VK does not have at all; matching never looks at them)
 * @returns {{entries: object[], unresolved: number}}
 */
export function buildNameEntries(candidates, names) {
    const entries = []
    let unresolved = 0
    for (const c of candidates) {
        const n = names[c.id]
        const titles = unique([normTitle(c.title), normTitle(n?.t)])
        const artists = unique([...(c.artists || []), ...(n?.a || [])].map(normArtist))
        if (!titles.length || !artists.length) {
            unresolved++
            continue
        }
        const d = c.durationSec || n?.d || 0
        const T = String(c.title || n?.t || '').slice(0, 300) // the list's own title is the real one; Yandex shows a replaced name for some tracks
        const A = (c.artists?.length ? c.artists : n?.a || []).map(a => String(a).slice(0, 200)).slice(0, 16)
        const cv = pickCover(c.cover, n?.c)
        const al = (typeof c.album === 'string' && c.album ? c.album : typeof n?.al === 'string' ? n.al : '').slice(0, 300)
        const cArtistsNorm = Array.isArray(c.artists) ? unique(c.artists.map(normArtist)) : []
        const nArtistsNorm = Array.isArray(n?.a) ? unique(n.a.map(normArtist)) : []
        const nAlbumArtistsNorm = Array.isArray(n?.aa) ? unique(n.aa.map(normArtist)) : []
        const yandexAllArtists = unique([...nArtistsNorm, ...nAlbumArtistsNorm])
        const yandexMismatch = cArtistsNorm.length > 0 && yandexAllArtists.length > 0 && !yandexAllArtists.some(a => cArtistsNorm.includes(a))
        let aa = []
        if (Array.isArray(c.albumArtists) && c.albumArtists.length) aa = unique(c.albumArtists.map(normArtist))
        else if (yandexMismatch) aa = cArtistsNorm
        else if (nAlbumArtistsNorm.length) aa = nAlbumArtistsNorm
        const y = c.year > 0 ? c.year : !yandexMismatch && n?.y > 0 ? n.y : 0
        const rd = typeof c.date === 'string' && c.date ? c.date : !yandexMismatch && typeof n?.rd === 'string' ? n.rd : ''
        const at = c.albumType || (!yandexMismatch && (n?.at === 'single' || n?.at === 'compilation') ? n.at : '')
        const tc = c.trackCount > 0 ? c.trackCount : !yandexMismatch && n?.tc > 0 ? n.tc : 0
        const altAl = !yandexMismatch && typeof n?.al === 'string' && n.al && normTitle(n.al) !== normTitle(al) ? n.al.slice(0, 300) : ''
        const came = { ...(y > 0 ? { y } : {}), ...(rd ? { rd } : {}), ...(at ? { at } : {}), ...(tc > 0 ? { tc } : {}), ...(altAl ? { aal: altAl } : {}) }
        const cNorm = normTitle(c.title)
        const nNorm = normTitle(n?.t)
        const ds = []
        const addAltDur = sec => {
            if (sec > 0 && d > 0 && Math.abs(sec - d) > DURATION_TOLERANCE && !ds.some(x => Math.abs(x - sec) <= DURATION_TOLERANCE)) ds.push(sec)
        }
        if (!yandexMismatch && n?.d > 0) addAltDur(n.d)
        if (c.altDurationSec > 0) addAltDur(c.altDurationSec)
        for (const t of titles) {
            const rn = !yandexMismatch && cNorm && t === nNorm && t !== cNorm ? { rn: 1 } : {}
            entries.push({ t, a: artists, d, ...(ds.length ? { ds } : {}), u: c.titleOnly ? '' : c.url, T, A, ...(aa.length ? { aa } : {}), ...(cv ? { cv } : {}), ...(al ? { al } : {}), ...(c.ly ? { ly: c.ly } : {}), ...came, ...rn })
        }
    }
    return { entries, unresolved }
}

/** Lookup structure over entries. Pure and fast: one Map hit per VK item, results memoised per (title, artist, duration). */
export function createNameIndex(entries = []) {
    const byTitle = new Map()
    for (const e of entries) {
        if (!e || typeof e.t !== 'string' || typeof e.u !== 'string' || !Array.isArray(e.a)) continue
        const list = byTitle.get(e.t)
        if (list) list.push(e)
        else byTitle.set(e.t, [e])
    }
    const memo = new Map()
    let byArtist = null
    let artistCatalog = null
    let allTracksUnique = null
    let all = null
    let albums = null
    let renamedAlbums = null

    function ensureArtists() {
        if (byArtist && artistCatalog && allTracksUnique) return
        byArtist = new Map()
        artistCatalog = new Map()
        allTracksUnique = []
        const seen = new Set()
        const displayCounts = new Map()
        for (const list of byTitle.values()) {
            for (const e of list) {
                if (!e.u || seen.has(e.u) || typeof e.T !== 'string' || !e.T || !Array.isArray(e.A) || !e.A.length) continue
                seen.add(e.u)
                const aa = Array.isArray(e.aa) ? e.aa : []
                const track = {
                    title: e.T,
                    artists: e.A,
                    primaryArtist: normArtist(e.A[0]),
                    albumArtists: aa,
                    albumType: typeof e.at === 'string' ? e.at : '',
                    durationSec: e.d,
                    url: e.u,
                    norm: e.t,
                    cover: e.cv || '',
                    album: e.al || '',
                    altAlbum: typeof e.aal === 'string' ? e.aal : '',
                    year: e.y || 0,
                    date: e.rd || '',
                    trackCount: e.tc || 0,
                    single: e.at === 'single',
                    lyrics: typeof e.ly === 'string' ? e.ly : '',
                }
                allTracksUnique.push(track)
                for (let idx = 0; idx < e.a.length; idx++) {
                    const a = e.a[idx]
                    const bucket = byArtist.get(a)
                    if (bucket) bucket.push(track)
                    else byArtist.set(a, [track])
                    const written = e.A.find(w => normArtist(w) === a)
                    if (written) {
                        let dc = displayCounts.get(a)
                        if (!dc) displayCounts.set(a, (dc = new Map()))
                        dc.set(written, (dc.get(written) || 0) + 1)
                    }
                }
            }
        }
        for (const [normName, tracks] of byArtist) {
            if (GENERIC_ALBUM_ARTISTS.has(normName)) continue
            const ownTracks = tracks.filter(t => t.albumType !== 'compilation' && (t.primaryArtist === normName || (t.albumArtists.length > 0 && t.albumArtists.includes(normName))))
            if (!ownTracks.length) continue
            const dc = displayCounts.get(normName)
            let displayName = ownTracks[0].artists.find(w => normArtist(w) === normName) || ownTracks[0].artists[0]
            if (dc) {
                let bestCount = -1
                for (const [name, c] of dc) {
                    if (c > bestCount) {
                        displayName = name
                        bestCount = c
                    }
                }
            }
            const sortedForCover = ownTracks.filter(t => t.cover).sort((a, b) => (b.year || 0) - (a.year || 0) || (b.date || '').localeCompare(a.date || ''))
            artistCatalog.set(normName, {
                normName,
                displayName,
                cover: sortedForCover[0]?.cover || '',
                ownTracks,
            })
        }
    }

    const toPatch = (e, masked) => {
        const patch = e.u ? { url: e.u } : {} // an entry without an address only knows the real title
        if (e.u && e.d > 0) patch.durationSec = e.d
        if (e.u && e.cv) patch.coverIfMissing = e.cv // greyed-out tracks come without a usable cover
        if (masked && e.T) patch.title = e.T // VK shows «у*****сь»: put the real title back
        if (e.u && e.al) patch.albumTitle = e.al
        return patch
    }

    /** Does the list's entry fit this VK track: a listed artist among the VK artists, and the lengths agree when both are known. */
    const durationMatches = (e, d) => {
        if (d <= 0 || e.d <= 0) return true
        if (Math.abs(e.d - d) <= DURATION_TOLERANCE) return true
        return Array.isArray(e.ds) && e.ds.some(alt => alt > 0 && Math.abs(alt - d) <= DURATION_TOLERANCE)
    }
    const acceptor = (artist, duration) => {
        const d = duration > 0 && duration <= STUB_SECONDS ? 0 : duration
        const haystack = ` ${normArtist(artist)} `
        return e => durationMatches(e, d) && e.a.some(a => haystack.includes(` ${a} `))
    }

    function find(title, artist, duration) {
        const accepts = acceptor(artist, duration)
        const pattern = maskPattern(title)
        let namesOnly = null
        if (pattern) {
            all ??= [...byTitle.values()].flat()
            // the artist and the length must fit as well: a pattern alone would match too many songs
            for (const e of all) {
                if (!pattern.test(e.t) || !accepts(e)) continue
                if (e.u) return toPatch(e, true)
                namesOnly ??= e // a track with audio wins; one that is only renamed still gives the title
            }
        }
        const list = byTitle.get(normTitle(title))
        if (list) {
            for (const e of list) {
                if (!accepts(e)) continue
                if (e.u) return toPatch(e, Boolean(e.rn))
                if (e.rn) namesOnly ??= e
            }
        }
        return namesOnly ? toPatch(namesOnly, true) : null
    }

    return {
        get size() {
            return byTitle.size
        },
        /** Diagnostics: the list entries that share the title but were not accepted (other artist or duration), or null. */
        explain(title) {
            const list = byTitle.get(normTitle(title))
            return list ? list.slice(0, 3).map(e => ({ artists: e.a.slice(0, 4), durationSec: e.d })) : null
        },
        /**
         * Tracks the list knows for an artist (normalised name, compared whole), one per audio file, with the names as written.
         * @returns {{title:string, artists:string[], durationSec:number, url:string, norm:string[]}[]}
         */
        forArtist(artist) {
            ensureArtists()
            return byArtist.get(normArtist(artist)) || []
        },
        /** Map of normalized artist name -> { normName, displayName, cover, ownTracks } for artists that own tracks in the list. */
        allArtists() {
            ensureArtists()
            return artistCatalog
        },
        /** Search own-catalog artists by query (with basic Russian-to-Latin / alias matching, e.g. «фейс» -> FACE). */
        searchArtists(query, limit = 5) {
            const variants = queryVariants(query)
            if (!variants.length) return []
            ensureArtists()
            const scored = []
            for (const info of artistCatalog.values()) {
                const name = info.normName
                let score = 0
                for (const v of variants) {
                    if (name === v) score = Math.max(score, 100)
                    else if (v.length >= 2 && name.startsWith(v)) score = Math.max(score, 70)
                    else if (v.length >= 3 && ` ${name}`.includes(` ${v}`)) score = Math.max(score, 50)
                }
                if (score > 0) scored.push({ info, score, count: info.ownTracks.length })
            }
            scored.sort((a, b) => b.score - a.score || b.count - a.count)
            return scored.slice(0, limit).map(x => x.info)
        },
        /** Search own-catalog tracks by title or artist query. */
        searchTracks(query, limit = 15) {
            const qt = normTitle(query)
            const variants = queryVariants(query)
            if (qt.length < 2 && !variants.length) return []
            ensureArtists()
            const variantSet = new Set(variants)
            const matchedArtists = new Map()
            for (const a of this.searchArtists(query, 5)) {
                matchedArtists.set(a.normName, variantSet.has(a.normName) ? 90 : 65)
            }
            const seenNorm = new Set()
            const scored = []
            for (const track of allTracksUnique) {
                if (track.albumType === 'compilation') continue
                let score = 0
                if (qt && track.norm === qt) score = 100
                else if (qt.length >= 2 && track.norm.startsWith(qt)) score = 75
                else if (qt.length >= 3 && track.norm.includes(qt)) score = 55
                const artistScore = matchedArtists.get(track.primaryArtist) || 0
                if (artistScore > score) score = artistScore
                if (!score) continue
                const dedup = `${track.primaryArtist}\u0000${track.norm}`
                if (seenNorm.has(dedup)) continue
                seenNorm.add(dedup)
                scored.push({ track, score, year: track.year || 0 })
            }
            scored.sort((a, b) => b.score - a.score || b.year - a.year)
            return scored.slice(0, limit).map(x => x.track)
        },
        /** Address of the lyrics file of a VK track (same rules as for the audio, the title may be masked), or null. */
        lyricsFor(title, artist, duration) {
            if (!byTitle.size || typeof title !== 'string' || typeof artist !== 'string') return null
            const accepts = acceptor(artist, Number(duration) || 0)
            const pattern = maskPattern(title)
            if (pattern) {
                all ??= [...byTitle.values()].flat()
                for (const e of all) if (e.ly && pattern.test(e.t) && accepts(e)) return e.ly
            }
            const list = byTitle.get(normTitle(title))
            if (list) for (const e of list) if (e.ly && accepts(e)) return e.ly
            return null
        },
        /** The real title of an album VK shows censored/renamed («О***** Круг», «Пока рэп не разлучит нас»), by the artist; null when unknown. */
        albumTitle(vkTitle, artist) {
            const haystack = ` ${normArtist(artist)} `
            if (!renamedAlbums) {
                renamedAlbums = new Map()
                const seen = new Set()
                for (const list of byTitle.values()) {
                    for (const e of list) {
                        if (!e.al || !e.aal) continue
                        const normAlt = normTitle(e.aal)
                        if (!normAlt) continue
                        const key = `${normAlt}\u0000${e.al}\u0000${e.a.join(',')}`
                        if (seen.has(key)) continue
                        seen.add(key)
                        const bucket = renamedAlbums.get(normAlt)
                        const item = { al: e.al, a: e.a }
                        if (bucket) bucket.push(item)
                        else renamedAlbums.set(normAlt, [item])
                    }
                }
            }
            if (renamedAlbums.size > 0) {
                const candidates = renamedAlbums.get(normTitle(vkTitle))
                if (candidates) {
                    const hit = candidates.find(x => x.a.some(a => haystack.includes(` ${a} `)))
                    if (hit) return hit.al
                }
            }
            const pattern = maskPattern(vkTitle)
            if (!pattern) return null
            if (!albums) {
                albums = []
                const seen = new Set()
                for (const list of byTitle.values()) {
                    for (const e of list) {
                        if (!e.al) continue
                        const key = `${e.al}\u0000${e.a.join(',')}`
                        if (seen.has(key)) continue
                        seen.add(key)
                        albums.push({ al: e.al, norm: normTitle(e.al), a: e.a })
                    }
                }
            }
            const hit = albums.find(x => pattern.test(x.norm) && x.a.some(a => haystack.includes(` ${a} `)))
            return hit ? hit.al : null
        },
        /** @returns {{url:string, durationSec?:number, coverIfMissing?:string, title?:string, albumTitle?:string}|null} */
        match(title, artist, duration) {
            if (!byTitle.size || typeof title !== 'string' || typeof artist !== 'string') return null
            const d = Number(duration) || 0
            const memoKey = `${title}\u0000${artist}\u0000${d}`
            if (memo.has(memoKey)) return memo.get(memoKey)
            const result = find(title, artist, d)
            if (memo.size >= 50_000) memo.clear()
            memo.set(memoKey, result)
            return result
        },
    }
}
