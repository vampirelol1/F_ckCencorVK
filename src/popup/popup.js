import { cleanToken, isListReady, normalizeSettings } from '../core/settings.js'
import { popupViewState } from '../core/popup-state.js'
import { safeUrl } from '../core/list.js'
import { formatReport } from '../core/report.js'
import { getReportFolder } from '../core/updatestore.js'

const $ = id => document.getElementById(id)

let settings = normalizeSettings(null)
let latestRemoteMeta = null
let latestYandexMeta = {}
let activeVkTabId = null
let latestTabStatus = null
let justUpdated = false
let updating = false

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

function renderView() {
    const view = popupViewState({
        settings,
        remoteMeta: latestRemoteMeta,
        yandexMeta: latestYandexMeta,
        tabStatus: latestTabStatus,
        justUpdated,
        updating,
    })
    const icon = $('brandIcon')
    if (icon) icon.src = view.listReady ? 'icons/ready-48.png' : 'icons/48.png'
    const state = $('state')
    if (state) {
        state.textContent = view.pill.text
        state.dataset.state = view.pill.state
    }
    $('listCard')?.classList.toggle('setup-first', view.needsSetup)
    const listHeading = $('listHeading')
    if (listHeading) listHeading.textContent = view.listHeading
    const updateBtn = $('update')
    if (updateBtn) {
        updateBtn.textContent = view.updateButton.text
        updateBtn.disabled = view.updateButton.disabled
        updateBtn.classList.toggle('primary', view.updateButton.primary)
    }
    $('open')?.classList.toggle('primary', view.openPrimary)
    const prog = $('updateProgress')
    const progFill = $('updateProgressFill')
    if (prog && progFill) {
        prog.hidden = !view.progress.visible
        progFill.classList.toggle('indeterminate', view.progress.percent === null)
        progFill.style.width = view.progress.percent === null ? '' : `${view.progress.percent}%`
    }
    const setupNote = $('setupNote')
    if (setupNote) {
        setupNote.hidden = !view.setupNote.visible
        if (view.setupNote.visible) say(setupNote, view.setupNote.text, view.setupNote.kind)
    }
    const tabBar = $('tabBar')
    if (tabBar) {
        tabBar.hidden = !view.tabBar.visible
        tabBar.className = view.tabBar.kind ? `tab-bar ${view.tabBar.kind}` : 'tab-bar'
        $('tabBarText').textContent = view.tabBar.text
        const reloadBtn = $('reloadTab')
        reloadBtn.hidden = !view.tabBar.showReload
        reloadBtn.textContent = view.tabBar.reloadLabel || 'Обновить'
    }
}

async function refreshTabStatus() {
    const id = await activeTabId()
    try {
        const reply = await chrome.tabs.sendMessage(id, { type: 'fck:status' })
        if (reply?.ok) {
            activeVkTabId = id
            latestTabStatus = reply
        } else {
            activeVkTabId = null
            latestTabStatus = null
        }
    } catch {
        activeVkTabId = null
        latestTabStatus = null
    }
    renderView()
}

async function showListStatus() {
    const { remote_meta: meta, yandex_meta: yMeta } = await chrome.storage.local.get(['remote_meta', 'yandex_meta'])
    latestRemoteMeta = meta || null
    latestYandexMeta = yMeta || {}
    renderView()
    const el = $('listStatus')
    if (!settings.listUrl) {
        $('namesStatus').textContent = ''
        $('update').hidden = true
        return say(el, 'Список замен не задан. Работают только ваши подмены из редактора.')
    }
    $('update').hidden = false
    if (!meta || !meta.checkedAt) return say(el, 'Нажмите кнопку ниже один раз, чтобы загрузить базу треков и запустить автозамену.')
    const base = `Треков в списке: ${meta.count ?? 0} · проверен ${ago(meta.checkedAt)}`
    const ready = isListReady({ settings, remoteMeta: latestRemoteMeta, yandexMeta: latestYandexMeta })
    if (meta.error) say(el, `${base}. Ошибка: ${meta.error}. Используется сохранённая копия.`, 'err')
    else say(el, base, ready ? 'ok' : '')
    await showNames()
}

async function showNames() {
    const { remote_meta: list, yandex_meta: meta = {} } = await chrome.storage.local.get(['remote_meta', 'yandex_meta'])
    latestRemoteMeta = list || null
    latestYandexMeta = meta || {}
    renderView()
    const el = $('namesStatus')
    if (list?.kind !== 'yandex' || !settings.listUrl) return say(el, '')
    const known = meta.matchable ?? 0
    const total = Number(meta.total ?? list?.count) || 0
    const ready = isListReady({ settings, remoteMeta: list, yandexMeta: meta })
    if (meta.running) {
        const pct = meta.todo > 0 ? ` (${Math.min(100, Math.round(((meta.done ?? 0) / meta.todo) * 100))}%)` : ''
        return say(el, `Загружаю названия: ${meta.done ?? 0} из ${meta.todo ?? '?'}${pct}…`)
    }
    const needsToken = Boolean(meta.error) && (meta.authError === true || /HTTP\s*(?:401|403)\b/.test(String(meta.error)))
    $('tokenBox').hidden = !needsToken
    if (meta.error) say(el, `Названия: ${meta.error}`, 'err')
    else if (known === 0) say(el, 'Названия ещё не загружены: нажмите кнопку ниже, чтобы завершить настройку.')
    else if (!ready) say(el, `Названия загружены только у ${known} из ${total} треков. Нажмите кнопку ниже, чтобы загрузить остальные и запустить автозамену.`)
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
    renderView()

    $('enabled').addEventListener('change', async e => {
        await save({ enabled: e.target.checked })
        renderView()
    })
    $('reloadTab').addEventListener('click', async () => {
        if (activeVkTabId == null) return
        try {
            await chrome.tabs.reload(activeVkTabId)
            window.close()
        } catch {
            await refreshTabStatus()
        }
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

    const buildReport = async () => {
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
        const pad = n => String(n).padStart(2, '0')
        const now = new Date()
        const filename = `fckcensor-vk-report-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.txt`
        return { reply, text, filename }
    }

    const triggerBlobDownload = (text, filename) => {
        const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = filename
        a.hidden = true
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 10_000)
    }

    const fallbackTextarea = (status, text, reply) => {
        const box = $('reportText')
        box.hidden = false
        box.value = text
        box.focus()
        box.select()
        if (!reply?.ok) return say(status, 'Вкладка ВК не ответила. Не удалось скачать файл — отчёт показан ниже без данных страницы.', 'err')
        say(status, 'Не удалось скачать файл — текст выделен ниже, нажмите Ctrl+C.', 'ok')
    }

    const showReportFolder = async () => {
        const btn = $('saveReportAs')
        if (!btn) return
        const { report_folder_name: storedName } = await chrome.storage.local.get('report_folder_name')
        let name = typeof storedName === 'string' ? storedName : ''
        if (!name) {
            const folder = await getReportFolder().catch(() => null)
            if (folder?.name) {
                name = folder.name
                chrome.storage.local.set({ report_folder_name: name }).catch(() => {})
            }
        }
        btn.classList.toggle('active', Boolean(name))
        btn.title = name
            ? `Папка для отчётов: «${name}» (нажмите, чтобы сменить или сбросить)`
            : 'Выбрать папку для сохранения отчётов'
    }

    $('copyReport').addEventListener('click', async () => {
        const status = $('reportStatus')
        const { reply, text, filename } = await buildReport()
        const box = $('reportText')
        const folder = await getReportFolder().catch(() => null)
        if (folder) {
            try {
                const perm = await folder.queryPermission?.({ mode: 'readwrite' }).catch(() => 'denied')
                if (perm === 'granted') {
                    const fh = await folder.getFileHandle(filename, { create: true })
                    const w = await fh.createWritable()
                    await w.write(text)
                    await w.close()
                    box.hidden = true
                    if (!reply?.ok) return say(status, `Вкладка ВК не ответила. Отчёт сохранён в «${folder.name}» без данных страницы: ${filename}`, 'err')
                    return say(status, `Отчёт сохранён в «${folder.name}»: ${filename}`, 'ok')
                }
            } catch {
                /* fall through to browser download with hint */
            }
            try {
                triggerBlobDownload(text, filename)
                box.hidden = true
                return say(status, `Нет доступа к папке «${folder.name}» — скачано в «Загрузки». Нажмите иконку папки, чтобы выбрать её заново.`, 'warn')
            } catch {
                return fallbackTextarea(status, text, reply)
            }
        }
        try {
            triggerBlobDownload(text, filename)
            box.hidden = true
            if (!reply?.ok) return say(status, `Вкладка ВК не ответила. Отчёт скачан без данных страницы: ${filename}`, 'err')
            say(status, `Отчёт скачан: ${filename}`, 'ok')
        } catch {
            fallbackTextarea(status, text, reply)
        }
    })

    $('saveReportAs')?.addEventListener('click', async () => {
        await chrome.tabs.create({ url: chrome.runtime.getURL('update.html?mode=report-folder') })
        window.close()
    })


    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return
        if (changes.settings) {
            settings = normalizeSettings(changes.settings.newValue)
        }
        if (changes.selfupdate_meta) showSelfUpdate()
        if (changes.report_folder_name) showReportFolder()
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
        updating = true
        justUpdated = false
        renderView()
        say($('listStatus'), 'Обновляю список…')
        say(status, '')
        try {
            const list = await chrome.runtime.sendMessage({ type: 'fck:refresh', force: true })
            if (list && list.ok === false) {
                return say($('listStatus'), `Не удалось загрузить: ${list.error}. Используется сохранённая копия.`, 'err')
            }
            await showListStatus()
            say(status, 'Загружаю названия…')
            const result = await chrome.runtime.sendMessage({ type: 'fck:resolve-names' })
            if (result && result.ok === false) {
                say(status, `Не вышло: ${result.error}`, 'err')
            } else {
                justUpdated = true
                await Promise.all([showNames(), refreshTabStatus()])
            }
        } finally {
            updating = false
            renderView()
        }
    })

    $('markReplaced').addEventListener('change', e => save({ markReplaced: e.target.checked }))

    $('saveToken').addEventListener('click', async () => {
        const status = $('tokenStatus')
        const raw = $('yandexToken').value.trim()
        const token = cleanToken(raw)
        if (raw && !token) return say(status, 'Это не похоже на OAuth-токен Яндекса: он состоит из букв, цифр, «_» и «-», без пробелов. Ничего не сохранено.', 'err')
        $('yandexToken').value = token // a pasted address or «OAuth …» is reduced to the token itself
        const { yandex_meta } = await chrome.storage.local.get('yandex_meta')
        if (yandex_meta?.error || yandex_meta?.authError) await chrome.storage.local.set({ yandex_meta: { ...yandex_meta, error: '', authError: false } }) // the old error no longer applies
        await save({ yandexToken: token })
        say(status, token ? `Токен принят (${token.length} символов). Нажмите «Обновить список и названия».` : 'Токен удалён.', 'ok')
    })

    await Promise.all([showSelfUpdate(), showListStatus(), refreshTabStatus(), showReportFolder()])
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
}

init()
