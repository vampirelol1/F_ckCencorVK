// Resolves Yandex Music track ids (the keys of FckCensor-style lists) to "artist - title" and builds the name index.
//
// Everything is resumable: names are saved after every batch, so a second click only asks for what is still missing.
// The request goes to api.music.yandex.net and needs the host permission that the popup asks for on the button click.

import { buildNameEntries } from '../core/names.js'
import { safeUrl } from '../core/list.js'
import { normalizeSettings } from '../core/settings.js'

const DEFAULT_API = 'https://api.music.yandex.net'
const BATCH = 100
const PAUSE_MS = 250

let running = false
const RETRY_MISSING_MS = 7 * 24 * 3600 * 1000 // ids Yandex did not return are asked again only after a week

async function apiBase() {
    // `yandex_api_base` is not a user setting: only the test harness writes it (extension storage is not reachable from web pages).
    const { yandex_api_base } = await chrome.storage.local.get('yandex_api_base')
    const safe = typeof yandex_api_base === 'string' ? safeUrl(yandex_api_base) : null
    return (safe || DEFAULT_API).replace(/\/+$/, '')
}

const setMeta = async patch => {
    const { yandex_meta } = await chrome.storage.local.get('yandex_meta')
    await chrome.storage.local.set({ yandex_meta: { ...yandex_meta, ...patch } })
}

/** Recompute the name index from candidates + resolved names. Cheap, called after every change of either. */
export async function rebuildNames() {
    const { yandex_candidates, yandex_names, extra_names } = await chrome.storage.local.get(['yandex_candidates', 'yandex_names', 'extra_names'])
    const candidates = Array.isArray(yandex_candidates) ? yandex_candidates : []
    const names = yandex_names && typeof yandex_names === 'object' ? yandex_names : {}
    const extras = Array.isArray(extra_names) ? extra_names : []
    const { entries, unresolved } = buildNameEntries(candidates, names)
    await chrome.storage.local.set({ remote_names: [...extras, ...entries] })
    await setMeta({ total: candidates.length, matchable: candidates.length - unresolved, at: Date.now() })
    return { total: candidates.length, matchable: candidates.length - unresolved }
}

// The API answers 403 (with an empty body) to a request it does not like. What it dislikes is not documented and cannot be tested from
// here, so the request is tried in the two ways Yandex's own clients make it, and the error tells what each of them got.
//   web     the music.yandex.ru site: its client name and its Origin/Referer (the token in the address bar of that site belongs to it)
//   android the mobile app: its client name and NO Origin (an extension would otherwise send chrome-extension://…)
const PROFILES = [
    { name: 'web', client: 'YandexMusicWebNext/1.0.0', tag: 'web' },
    { name: 'android', client: 'YandexMusicAndroid/24023231', tag: 'plain' },
]
const RULE_WEB = 9101
const RULE_PLAIN = 9102

async function installHeaderRules() {
    const condition = tag => ({ urlFilter: `||api.music.yandex.net/tracks?fck=${tag}`, resourceTypes: ['xmlhttprequest', 'other'], tabIds: [-1] })
    try {
        await chrome.declarativeNetRequest.updateSessionRules({
            removeRuleIds: [RULE_WEB, RULE_PLAIN],
            addRules: [
                { id: RULE_WEB, priority: 1, condition: condition('web'), action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'set', value: 'https://music.yandex.ru' }, { header: 'referer', operation: 'set', value: 'https://music.yandex.ru/' }] } },
                { id: RULE_PLAIN, priority: 1, condition: condition('plain'), action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'remove' }] } },
            ],
        })
    } catch {
        /* no declarativeNetRequest or no host access: the request is then made as it is */
    }
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

function describeHttp(attempts, hasToken) {
    const last = attempts[attempts.length - 1]
    const status = last.status
    const trail = attempts.map(a => `${a.name}: HTTP ${a.status}${a.detail ? ` (${a.detail})` : ''}`).join('; ')
    if (status === 429) return 'HTTP 429: слишком много запросов. Подождите минуту и нажмите кнопку ещё раз, уже найденное сохранено.'
    if (status === 401 || status === 403) {
        const hint = hasToken
            ? 'Токен отправлен, но Яндекс ответил отказом. Возможно, токен не от того приложения или истёк.'
            : 'Яндекс не отдаёт названия без входа: вставьте OAuth-токен в поле ниже и нажмите «Сохранить токен».'
        return `Яндекс отказал. ${hint} Попытки — ${trail}.`
    }
    return `Не вышло. Попытки — ${trail}.`
}

/** Short, single-line excerpt of an error body for the user. The request carried the token, the answer cannot contain it. */
async function bodyExcerpt(response) {
    try {
        return (await response.text()).replace(/\s+/g, ' ').trim().slice(0, 160)
    } catch {
        return ''
    }
}

/** What a refusal looks like from outside: a few harmless headers and the start of the body. */
async function refusalDetail(response) {
    const parts = []
    for (const h of ['server', 'content-type', 'x-request-id']) {
        const v = response.headers.get(h)
        if (v) parts.push(`${h}=${v.slice(0, 60)}`)
    }
    const body = await bodyExcerpt(response)
    parts.push(body ? `ответ «${body}»` : 'пустой ответ')
    return parts.join(', ')
}

export async function resolveNames() {
    if (running) return { ok: false, error: 'Уже выполняется' }
    running = true
    try {
        const { yandex_candidates, yandex_names, settings } = await chrome.storage.local.get(['yandex_candidates', 'yandex_names', 'settings'])
        const candidates = Array.isArray(yandex_candidates) ? yandex_candidates : []
        const names = yandex_names && typeof yandex_names === 'object' ? { ...yandex_names } : {}
        const todo = candidates.map(c => c.id).filter(id => id.length <= 12 && (!names[id] || (names[id].m ? Date.now() - names[id].m > RETRY_MISSING_MS : names[id].c === undefined || names[id].al === undefined || names[id].y === undefined || names[id].aa === undefined || names[id].tc === undefined)))
        const { yandexToken } = normalizeSettings(settings)
        const base = await apiBase()
        const { yandex_profile } = await chrome.storage.local.get('yandex_profile')
        let preferred = typeof yandex_profile === 'string' ? yandex_profile : ''
        if (base === DEFAULT_API) await installHeaderRules()

        await setMeta({ running: true, error: '', authError: false, done: 0, todo: todo.length })
        for (let i = 0; i < todo.length; i += BATCH) {
            const ids = todo.slice(i, i + BATCH)
            const attempts = []
            let response = null
            // the profile that worked last time goes first; on a custom (test) address there is just one plain request
            const custom = base !== DEFAULT_API
            const order = custom ? [PROFILES[1]] : [...PROFILES].sort((a, b) => (b.name === preferred) - (a.name === preferred))
            for (const profile of order) {
                const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', 'x-yandex-music-client': profile.client }
                if (yandexToken) headers.authorization = `OAuth ${yandexToken}`
                try {
                    response = await fetch(`${base}/tracks${custom ? '' : `?fck=${profile.tag}`}`, { method: 'POST', headers, body: `track-ids=${ids.join(',')}`, credentials: 'omit', cache: 'no-store' })
                } catch {
                    throw new Error('Не удалось связаться с Яндекс Музыкой. Проверьте, что вы разрешили доступ к api.music.yandex.net и что сайт открывается.')
                }
                if (response.ok) {
                    if (!custom && preferred !== profile.name) {
                        preferred = profile.name
                        await chrome.storage.local.set({ yandex_profile: profile.name })
                    }
                    break
                }
                attempts.push({ name: profile.name, status: response.status, detail: await refusalDetail(response) })
                if (response.status !== 401 && response.status !== 403) break // only a refusal is worth another way of asking
            }
            if (!response || !response.ok) {
                const err = new Error(describeHttp(attempts, !!yandexToken))
                const lastStatus = attempts[attempts.length - 1]?.status
                if (lastStatus === 401 || lastStatus === 403) err.auth = true
                throw err
            }
            let json
            try {
                json = await response.json()
            } catch {
                throw new Error('Яндекс Музыка ответила не в том формате (не JSON)')
            }
            const list = Array.isArray(json?.result) ? json.result : []
            const answered = new Set()
            for (const t of list) {
                const id = String(t?.id ?? '').split(':')[0]
                if (!/^\d{1,12}$/.test(id) || typeof t.title !== 'string' || !t.title) continue
                const artists = Array.isArray(t.artists) ? t.artists.map(a => (a && typeof a.name === 'string' ? a.name : '')).filter(Boolean) : []
                const title = typeof t.version === 'string' && t.version ? `${t.title} (${t.version})` : t.title
                answered.add(id)
                names[id] = { t: title.slice(0, 300), a: artists.slice(0, 16).map(a => a.slice(0, 200)) }
                if (Number.isFinite(t.durationMs) && t.durationMs > 0) names[id].d = Math.round(t.durationMs / 1000)
                const cover = typeof t.coverUri === 'string' ? t.coverUri : Array.isArray(t.albums) && typeof t.albums[0]?.coverUri === 'string' ? t.albums[0].coverUri : ''
                names[id].al = (Array.isArray(t.albums) && typeof t.albums[0]?.title === 'string' ? t.albums[0].title : '').slice(0, 300)
                // when it came out: the releases added to VK's lists are placed by it (0 = Yandex does not say)
                const album = Array.isArray(t.albums) && t.albums[0] && typeof t.albums[0] === 'object' ? t.albums[0] : {}
                const albumArtists = Array.isArray(album.artists) ? album.artists.map(a => (a && typeof a.name === 'string' ? a.name.slice(0, 200) : '')).filter(Boolean).slice(0, 16) : []
                names[id].aa = albumArtists
                names[id].y = Number.isInteger(album.year) && album.year > 1900 && album.year < 2200 ? album.year : 0
                names[id].tc = Number.isInteger(album.trackCount) && album.trackCount > 0 ? album.trackCount : 0
                if (typeof album.releaseDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(album.releaseDate)) names[id].rd = album.releaseDate.slice(0, 10)
                if (album.type === 'single' || album.type === 'compilation') names[id].at = album.type
                names[id].c = cover.slice(0, 400) // '' = Yandex has no cover; the field also tells that this id was already asked for it
            }
            for (const id of ids) if (!answered.has(id)) names[id] = { m: Date.now() } // not known to Yandex: remember that, do not ask again right away
            await chrome.storage.local.set({ yandex_names: names })
            await rebuildNames()
            await setMeta({ done: Math.min(todo.length, i + ids.length) })
            if (i + BATCH < todo.length) await sleep(PAUSE_MS)
        }
        const result = await rebuildNames()
        await setMeta({ running: false, error: '', authError: false })
        return { ok: true, ...result }
    } catch (error) {
        const message = String((error && error.message) || error)
        await setMeta({ running: false, error: message, authError: error?.auth === true })
        return { ok: false, error: message }
    } finally {
        running = false
    }
}
