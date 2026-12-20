// Page opened from the popup: asks the user for the folder of the extension (needs a click and a real window; a popup would close
// itself when the system dialog opens), then installs the downloaded package into it.

import { checkFolder } from '../core/fsinstall.js'
import { getFolder, putFolder } from '../core/updatestore.js'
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

async function init() {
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
