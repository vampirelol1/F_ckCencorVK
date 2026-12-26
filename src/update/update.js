// Page opened from the popup: asks the user for the folder of the extension (needs a click and a real window; a popup would close
// itself when the system dialog opens), then installs the downloaded package into it.

import { checkFolder } from '../core/fsinstall.js'
import { clearReportFolder, getFolder, getReportFolder, putFolder, putReportFolder } from '../core/updatestore.js'
import { applyStaged } from '../background/selfupdate.js'

const $ = id => document.getElementById(id)
const current = chrome.runtime.getManifest()

function say(text, kind = '') {
    $('status').textContent = text
    $('status').className = 'hint ' + kind
}

function showNotes(meta) {
    const box = $('notes')
    box.textContent = ''
    const notes = Array.isArray(meta.notes) ? meta.notes : []
    if (!meta.available) {
        box.textContent = meta.latest ? 'Установлена последняя версия.' : 'Обновление ещё не проверялось.'
        return
    }
    if (!notes.length) box.textContent = 'Список изменений не приложен.'
    for (const section of notes) {
        const h = document.createElement('b')
        h.textContent = `Версия ${section.version}${section.date ? ` · ${section.date}` : ''}`
        const ul = document.createElement('ul')
        for (const line of section.lines) {
            const li = document.createElement('li')
            li.textContent = line
            ul.append(li)
        }
        box.append(h, ul)
    }
}

async function install(folder, { ask }) {
    say('Устанавливаю…')
    const result = await applyStaged({ ask, folder })
    if (result.ok) {
        say(`Версия ${result.version} установлена. Расширение сейчас перезапустится; обновите вкладку ВК.`, 'ok')
        $('pick').hidden = true
        $('grant').hidden = true
        if (typeof __FCK_TEST__ === 'undefined' || !__FCK_TEST__) setTimeout(() => chrome.runtime.reload(), 800)
        return
    }
    if (result.need === 'permission') {
        $('grant').hidden = false
        return say('Браузер просит подтвердить доступ к папке. Нажмите «Разрешить запись…».', 'err')
    }
    say(result.error || 'Сначала выберите папку расширения.', 'err')
}

async function initReportFolder() {
    document.title = 'Папка для отчётов — FckCensor VK'
    const h1 = document.querySelector('h1')
    if (h1) h1.textContent = 'Папка для отчётов'
    const notesCard = $('notes')?.closest('section')
    if (notesCard) notesCard.setAttribute('hidden', '')
    const pickCard = $('pick')?.closest('section')
    const pickHeading = pickCard?.querySelector('h2')
    if (pickHeading) pickHeading.textContent = 'Сохранение отчётов'
    $('explain').textContent = 'Выберите папку один раз — после этого кнопка «Скачать отчёт (.txt)» в расширении будет сохранять .txt-файлы прямо туда.'
    $('pick').textContent = 'Выбрать папку для отчётов'
    $('grant').textContent = 'Сбросить папку (скачивать в «Загрузки»)'

    const refresh = async () => {
        const folder = await getReportFolder().catch(() => null)
        if (folder) {
            $('versions').textContent = `Папка: «${folder.name}»`
            await chrome.storage.local.set({ report_folder_name: folder.name })
            $('grant').hidden = false
            const perm = await folder.queryPermission?.({ mode: 'readwrite' }).catch(() => 'prompt')
            if (perm === 'granted') {
                say(`Отчёты сохраняются прямо в «${folder.name}».`, 'ok')
            } else {
                say(`Браузер просит подтвердить доступ к папке «${folder.name}». Нажмите «Выбрать папку для отчётов», чтобы выдать разрешение.`)
            }
        } else {
            $('versions').textContent = 'Не выбрана (обычные «Загрузки»)'
            await chrome.storage.local.remove('report_folder_name')
            $('grant').hidden = true
        }
    }

    $('pick').addEventListener('click', async () => {
        let folder
        try {
            folder = await showDirectoryPicker({ id: 'fck-reports', mode: 'readwrite' })
        } catch (error) {
            return say(error && error.name === 'AbortError' ? 'Папка не выбрана.' : `Не удалось открыть выбор папки: ${error.message}`, 'err')
        }
        try {
            let perm = await folder.queryPermission?.({ mode: 'readwrite' })
            if (perm !== 'granted' && typeof folder.requestPermission === 'function') {
                perm = await folder.requestPermission({ mode: 'readwrite' })
            }
            if (perm && perm !== 'granted') return say('Без разрешения на запись сохранять отчёты в эту папку не получится.', 'err')
        } catch {
            /* ignore if API unavailable */
        }
        await putReportFolder(folder)
        await chrome.storage.local.set({ report_folder_name: folder.name })
        await refresh()
        say(`Папка «${folder.name}» сохранена! Теперь отчёты будут сохраняться прямо туда. Эту вкладку можно закрыть.`, 'ok')
    })

    $('grant').addEventListener('click', async () => {
        await clearReportFolder()
        await chrome.storage.local.remove('report_folder_name')
        await refresh()
        say('Папка сброшена: отчёты снова будут скачиваться в обычные «Загрузки».')
    })

    await refresh()
}

async function init() {
    if (new URLSearchParams(location.search).get('mode') === 'report-folder') return initReportFolder()
    const { selfupdate_meta: meta = {} } = await chrome.storage.local.get('selfupdate_meta')
    $('versions').textContent = meta.available ? `установлена ${current.version} → доступна ${meta.latest}` : `установлена ${current.version}`
    showNotes(meta)
    if (!meta.available) {
        $('pick').disabled = true
        return say('Нечего устанавливать.')
    }
    // make sure the package is downloaded
    const checked = await chrome.runtime.sendMessage({ type: 'fck:selfupdate-check' })
    if (checked && checked.ok === false) return say(`Не удалось скачать обновление: ${checked.error}`, 'err')

    $('pick').addEventListener('click', async () => {
        let folder
        try {
            folder = await showDirectoryPicker({ id: 'fck-extension', mode: 'readwrite' })
        } catch (error) {
            return say(error && error.name === 'AbortError' ? 'Папка не выбрана.' : `Не удалось открыть выбор папки: ${error.message}`, 'err')
        }
        const check = await checkFolder(folder, current)
        if (!check.ok) return say(check.reason, 'err')
        await putFolder(folder)
        await install(folder, { ask: true })
    })
    $('grant').addEventListener('click', async () => {
        const folder = await getFolder()
        if (!folder) return say('Сначала выберите папку расширения.', 'err')
        await install(folder, { ask: true })
    })
    const saved = await getFolder()
    if (saved) {
        say('Папка уже выбрана раньше. Если браузер попросит подтверждение, нажмите «Разрешить запись…».')
        $('grant').hidden = false
    }
}

init()
