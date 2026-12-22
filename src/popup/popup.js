import { cleanToken, isListReady, normalizeSettings } from '../core/settings.js'
import { safeUrl } from '../core/list.js'
import { formatReport } from '../core/report.js'

const $ = id => document.getElementById(id)

let settings = normalizeSettings(null)

async function save(patch) {
    settings = normalizeSettings({ ...settings, ...patch, adapter: { ...settings.adapter, ...(patch.adapter || {}) } })
    await chrome.storage.local.set({ settings })
}

function say(el, text, kind = '') {
    el.textContent = text
    el.className = 'hint ' + kind
}

function ago(ms) {
    const s = Math.round((Date.now() - ms) / 1000)
    if (s < 60) return 'только что'
    if (s < 3600) return `${Math.round(s / 60)} мин назад`
    if (s < 86400) return `${Math.round(s / 3600)} ч назад`
    return `${Math.round(s / 86400)} дн назад`
}

function updateBrandIcon(remoteMeta, yandexMeta) {
    const icon = $('brandIcon')
    if (!icon) return
    icon.src = isListReady({ settings, remoteMeta, yandexMeta }) ? 'icons/ready-48.png' : 'icons/48.png'
}

async function showListStatus() {
    const { remote_meta: meta, yandex_meta: yMeta } = await chrome.storage.local.get(['remote_meta', 'yandex_meta'])
    updateBrandIcon(meta, yMeta)
    const el = $('listStatus')
    if (!settings.listUrl) {
        $('namesStatus').textContent = ''
        $('update').hidden = true
        return say(el, 'Список замен не задан. Работают только ваши подмены из редактора.')
    }
    $('update').hidden = false
    if (!meta || !meta.checkedAt) return say(el, 'Список ещё не загружался. Нажмите кнопку.')
    const base = `Треков в списке: ${meta.count ?? 0} · проверен ${ago(meta.checkedAt)}`
    if (meta.error) say(el, `${base}. Ошибка: ${meta.error}. Используется сохранённая копия.`, 'err')
    else say(el, base, 'ok')
    await showNames()
}

async function showNames() {
    const { remote_meta: list, yandex_meta: meta = {} } = await chrome.storage.local.get(['remote_meta', 'yandex_meta'])
    updateBrandIcon(list, meta)
    const el = $('namesStatus')
    if (list?.kind !== 'yandex' || !settings.listUrl) return say(el, '')
    const known = meta.matchable ?? 0
    $('update').disabled = !!meta.running
    if (meta.running) return say(el, `Получаю названия… ${meta.done ?? 0} из ${meta.todo ?? '?'}`)
    $('tokenBox').hidden = !meta.error
    if (meta.error) say(el, `Названия: ${meta.error}`, 'err')
    else if (known === 0) say(el, 'Названия ещё не загружены: без них трек ВК не опознать. Нажмите кнопку.')
    else say(el, `Названия известны у ${known} треков. После обновления перезагрузите вкладку ВК.`, 'ok')
}

async function showSelfUpdate() {
    const { selfupdate_meta: meta = {} } = await chrome.storage.local.get('selfupdate_meta')
    const version = chrome.runtime.getManifest().version
    const box = $('selfNotes')
    box.textContent = ''
    box.hidden = true
    $('selfInstall').hidden = !meta.available
    if (meta.available) {
        say($('selfStatus'), `Доступна версия ${meta.latest} (у вас ${version})${meta.staged ? ', уже скачана' : ''}.`, 'ok')
        for (const section of meta.notes || []) {
            const h = document.createElement('b')
            h.textContent = `${section.version}${section.date ? ` · ${section.date}` : ''}`
            const ul = document.createElement('ul')
            for (const line of section.lines.slice(0, 8)) {
                const li = document.createElement('li')
                li.textContent = line
                ul.append(li)
            }
            box.append(h, ul)
        }
        box.hidden = !box.childNodes.length
    } else if (meta.error) say($('selfStatus'), `Версия ${version}. Проверка не удалась: ${meta.error}`, 'err')
    else if (meta.checkedAt) say($('selfStatus'), `Версия ${version} · последняя · проверено ${ago(meta.checkedAt)}. Проверка идёт сама раз в час.`, 'ok')
    else say($('selfStatus'), `Версия ${version}. Проверка идёт сама раз в час.`)
}

async function activeTabId() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    return tab?.id
}

async function init() {
    const { settings: stored } = await chrome.storage.local.get('settings')
    settings = normalizeSettings(stored)

    $('enabled').checked = settings.enabled
    $('markReplaced').checked = settings.markReplaced
    $('yandexToken').value = settings.yandexToken
    const refreshState = () => {
        $('state').textContent = settings.enabled ? (settings.lite ? 'упрощённый' : 'включено') : 'выключено'
        $('state').dataset.on = settings.enabled ? '1' : '0'
    }
    refreshState()

    $('enabled').addEventListener('change', async e => {
        await save({ enabled: e.target.checked })
        refreshState()
    })
    $('open').addEventListener('click', async () => {
        const id = await activeTabId()
        const hint = $('openHint')
        try {
            const reply = await chrome.tabs.sendMessage(id, { type: 'fck:open-editor' })
            if (reply?.ok) return window.close()
            say(hint, 'Страница ещё загружается — попробуйте через секунду.', 'err')
        } catch {
            say(hint, 'Откройте вкладку vk.ru (и обновите её после установки расширения), затем повторите.', 'err')
        }
    })

    $('copyReport').addEventListener('click', async () => {
        const status = $('reportStatus')
        let reply = null
        try {
            reply = await chrome.tabs.sendMessage(await activeTabId(), { type: 'fck:report' })
        } catch {
            reply = null
        }
        const { remote_meta, yandex_meta } = await chrome.storage.local.get(['remote_meta', 'yandex_meta'])
        const text = formatReport({
            version: chrome.runtime.getManifest().version,
            settings: { enabled: settings.enabled, lite: settings.lite, nameMatch: settings.nameMatch, jsonPattern: settings.adapter.jsonPattern, index: settings.adapter.index },
            page: reply?.ok ? reply.data : null,
            content: reply?.ok ? reply : null,
            list: remote_meta,
            yandex: yandex_meta,
        })
        const box = $('reportText')
        box.hidden = false
        box.value = text
        box.focus()
        box.select()
        if (!reply?.ok) return say(status, 'Вкладка ВК не ответила. Откройте vk.ru, обновите страницу и нажмите кнопку на ней. Отчёт ниже без данных страницы.', 'err')
        try {
            await navigator.clipboard.writeText(text)
            say(status, 'Скопировано. Вставьте текст в чат.', 'ok')
        } catch {
            say(status, 'Текст выделен ниже: нажмите Ctrl+C и вставьте в чат.', 'ok')
        }
    })


    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return
        if (changes.settings) {
            settings = normalizeSettings(changes.settings.newValue)
        }
        if (changes.selfupdate_meta) showSelfUpdate()
        if (changes.settings || changes.remote_meta) showListStatus()
        else if (changes.yandex_meta) showNames()
    })

    $('update').addEventListener('click', async () => {
        const status = $('namesStatus')
        const { yandex_api_base: custom } = await chrome.storage.local.get('yandex_api_base')
        const origins = [new URL(typeof custom === 'string' && safeUrl(custom) ? custom : 'https://api.music.yandex.net').origin + '/*']
        try {
            // must be requested inside the click handler; resolves at once when the access was granted before
            if (!(await chrome.permissions.contains({ origins })) && !(await chrome.permissions.request({ origins }))) {
                return say(status, 'Без доступа к api.music.yandex.net названия не получить. Нажмите кнопку ещё раз и разрешите.', 'err')
            }
        } catch {
            /* fall through: the worker reports a precise error if the request cannot be made */
        }
        $('update').disabled = true
        say($('listStatus'), 'Обновляю список…')
        say(status, '')
        const list = await chrome.runtime.sendMessage({ type: 'fck:refresh', force: true })
        if (list && list.ok === false) {
            $('update').disabled = false
            return say($('listStatus'), `Не удалось загрузить: ${list.error}. Используется сохранённая копия.`, 'err')
        }
        await showListStatus()
        say(status, 'Получаю названия…')
        const result = await chrome.runtime.sendMessage({ type: 'fck:resolve-names' })
        $('update').disabled = false
        if (result && result.ok === false) say(status, `Не вышло: ${result.error}`, 'err')
        else await showNames()
    })

    $('markReplaced').addEventListener('change', e => save({ markReplaced: e.target.checked }))

    $('saveToken').addEventListener('click', async () => {
        const status = $('tokenStatus')
        const raw = $('yandexToken').value.trim()
        const token = cleanToken(raw)
        if (raw && !token) return say(status, 'Это не похоже на OAuth-токен Яндекса: он состоит из букв, цифр, «_» и «-», без пробелов. Ничего не сохранено.', 'err')
        $('yandexToken').value = token // a pasted address or «OAuth …» is reduced to the token itself
        const { yandex_meta } = await chrome.storage.local.get('yandex_meta')
        if (yandex_meta?.error) await chrome.storage.local.set({ yandex_meta: { ...yandex_meta, error: '' } }) // the old error no longer applies
        await save({ yandexToken: token })
        say(status, token ? `Токен принят (${token.length} символов). Нажмите «Обновить список и названия».` : 'Токен удалён.', 'ok')
    })

    await showSelfUpdate()
    $('selfCheck').addEventListener('click', async () => {
        $('selfCheck').disabled = true
        say($('selfStatus'), 'Проверяю…')
        const result = await chrome.runtime.sendMessage({ type: 'fck:selfupdate-check' })
        $('selfCheck').disabled = false
        if (result && result.ok === false) say($('selfStatus'), `Не удалось проверить: ${result.error}`, 'err')
        else await showSelfUpdate()
    })
    $('selfInstall').addEventListener('click', async () => {
        $('selfInstall').disabled = true
        say($('selfStatus'), 'Устанавливаю…')
        const result = await chrome.runtime.sendMessage({ type: 'fck:selfupdate-apply' })
        $('selfInstall').disabled = false
        if (result?.ok) return say($('selfStatus'), `Версия ${result.version} установлена, расширение перезапускается. Обновите вкладку ВК.`, 'ok')
        if (result?.need) {
            // choosing the folder needs a real window: a popup closes itself when the system dialog opens
            await chrome.tabs.create({ url: chrome.runtime.getURL('update.html') })
            return window.close()
        }
        say($('selfStatus'), result?.error || 'Не удалось установить обновление.', 'err')
    })

    await showListStatus()
}

init()
