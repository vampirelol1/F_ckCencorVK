// In-page editor. Lives in a closed-off Shadow DOM, so it does not depend on VK's markup or CSS
// and cannot be broken by (or break) VK's styles. It is opened from the popup or with Alt+Shift+F.

import { parseTrackRef } from '../core/ids.js'
import { censorshipIssueUrl } from '../core/issue.js'
import { decodeEntities } from '../core/text.js'

const CSS = `
:host { all: initial }
* { box-sizing: border-box; font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif }
:host { --bg: #ffffff; --inset: #f4f5fb; --line: #e3e5ef; --fg: #14161f; --muted: #6a7083; --accent: #5557ee; --accent-hover: #4547d8; --accent-fg: #fff; --accent-soft: rgba(85, 87, 238, .10); --field: #f4f5fb; --danger: #d02b2b; --ok: #138a4a }
@media (prefers-color-scheme: dark) { :host { --bg: #181a25; --inset: #1f2230; --line: #2a2d3e; --fg: #eceef7; --muted: #9aa0b8; --accent: #8587ff; --accent-hover: #9c9eff; --accent-fg: #0d0e1a; --accent-soft: rgba(133, 135, 255, .14); --field: #1f2230; --danger: #ff7272; --ok: #4fcf8a } }
.panel { position: fixed; top: 16px; right: 16px; width: 430px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px); overflow: auto;
  background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 16px; box-shadow: 0 18px 60px rgba(10, 12, 24, .38), 0 2px 8px rgba(10, 12, 24, .18); z-index: 2147483647 }
header { display: flex; align-items: center; justify-content: space-between; padding: 14px 16px 6px }
header b { font-size: 15px; font-weight: 700; letter-spacing: -.01em; display: inline-flex; align-items: center; gap: 8px }
header b::before { content: ""; width: 10px; height: 10px; border-radius: 3px; background: var(--accent); box-shadow: 0 0 0 4px var(--accent-soft) }
button { cursor: pointer; border: 1px solid var(--line); background: var(--bg); color: var(--fg); border-radius: 9px; padding: 7px 12px; font-weight: 600; transition: background .12s, border-color .12s }
button:hover { border-color: var(--accent) }
button.primary { background: var(--accent); color: var(--accent-fg); border-color: transparent }
button.primary:hover { background: var(--accent-hover) }
button.danger { color: var(--danger) }
button.danger:hover { border-color: var(--danger) }
button.ghost { border-color: transparent; background: transparent; color: var(--muted) }
button.ghost:hover { color: var(--fg); background: var(--inset) }
button:disabled { opacity: .5; cursor: default }
button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px }
nav { display: flex; gap: 4px; margin: 6px 16px 0; padding: 3px; background: var(--inset); border-radius: 11px }
nav button { flex: 1; border: 0; border-radius: 8px; background: transparent; color: var(--muted); padding: 6px 4px; font-size: 12px; white-space: nowrap }
nav button:hover { color: var(--fg) }
nav button[aria-selected=true] { background: var(--bg); color: var(--fg); box-shadow: 0 1px 3px rgba(10, 12, 24, .16) }
section { padding: 14px 16px 16px; display: grid; gap: 10px }
label { display: grid; gap: 4px; color: var(--muted); font-size: 12px; font-weight: 600 }
input[type=text], input[type=url], input[type=number], textarea { width: 100%; padding: 8px 10px; border: 1px solid var(--line); border-radius: 9px; background: var(--field); color: var(--fg); font-weight: 400 }
input[type=text]:focus, input[type=url]:focus, input[type=number]:focus, textarea:focus { border-color: var(--accent) }
input[type=checkbox] { margin-right: 6px; accent-color: var(--accent) }
input[type=file] { color: var(--muted); font-weight: 400 }
input[type=file]::file-selector-button { cursor: pointer; margin-right: 10px; padding: 7px 12px; border: 1px solid var(--line); border-radius: 9px; background: var(--bg); color: var(--fg); font-weight: 600 }
input[type=file]::file-selector-button:hover { border-color: var(--accent) }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap }
.grow { flex: 1 }
.hint { color: var(--muted); font-size: 12px }
.info { min-height: 2.8em; padding: 8px 10px; border-radius: 9px; background: var(--inset) }
.note { min-height: 1.4em }
.status { min-height: 18px; font-size: 12px } .status.err { color: var(--danger) } .status.ok { color: var(--ok) }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px }
li { display: flex; gap: 10px; align-items: center; justify-content: space-between; padding: 9px 11px; border: 1px solid var(--line); border-radius: 11px; background: var(--bg); transition: border-color .12s }
li:hover { border-color: var(--accent) }
li .t { min-width: 0 } li .t div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 600 } li .t small { color: var(--muted) }
.badge { display: inline-block; padding: 1px 8px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-size: 11px; font-weight: 600 }
`

function h(tag, props = {}, ...children) {
    const el = document.createElement(tag)
    for (const [k, v] of Object.entries(props)) {
        if (k === 'class') el.className = v
        else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v)
        else if (v === true) el.setAttribute(k, '')
        else if (v !== false && v != null) el.setAttribute(k, v)
    }
    for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)))
    return el
}

function audioDuration(url) {
    return new Promise(resolve => {
        const audio = new Audio()
        const done = value => {
            audio.src = ''
            resolve(value)
        }
        audio.preload = 'metadata'
        audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) && audio.duration > 0 ? Math.round(audio.duration) : undefined)
        audio.onerror = () => done(undefined)
        setTimeout(() => done(undefined), 4000)
        audio.src = url
    })
}

/**
 * @param {{local:ReturnType<typeof import('./local.js').createLocal>, store:import('../core/store.js').SpoofStore, getSeen:()=>Array<{key:string,title:string,artist:string}>, getCurrentTrack?:()=>Promise<{key:string,title:string,artist:string,durationSec:number}|null>}} deps
 */
export function createEditor({ local, store, getSeen, getCurrentTrack }) {
    let host = null
    let root = null
    let tab = 'edit'
    let draftKey = ''
    let playingTrack = null
    let openSeq = 0
    let flash = null // { text, kind } shown once on the next render of the "mine" tab

    const close = () => {
        openSeq++
        host?.remove()
        host = root = null
        document.removeEventListener('keydown', onKey, true)
    }
    const onKey = e => {
        if (e.key === 'Escape') close()
    }

    function open(key) {
        const seq = ++openSeq
        if (key) {
            draftKey = key
            tab = 'edit'
        }
        if (!host) {
            host = document.createElement('div')
            host.id = 'fckcensor-vk-editor'
            root = host.attachShadow({ mode: typeof __FCK_TEST__ !== 'undefined' && __FCK_TEST__ ? 'open' : 'closed' })
            root.append(h('style', {}, CSS))
            document.documentElement.append(host)
            document.addEventListener('keydown', onKey, true)
        }
        render()
        if (!key && typeof getCurrentTrack === 'function') {
            getCurrentTrack().then(cur => {
                if (seq !== openSeq || !host || !cur?.key) return
                playingTrack = cur
                draftKey = cur.key
                tab = 'edit'
                render()
            })
        }
    }

    function render() {
        for (const node of [...root.childNodes]) if (node.nodeName !== 'STYLE') node.remove()
        const tabs = [
            ['edit', 'Редактор'],
            ['mine', `Мои подмены (${local.list().length})`],
            ['seen', `Недавние (${getSeen().length})`],
        ]
        root.append(
            h(
                'div',
                { class: 'panel', role: 'dialog', 'aria-label': 'FckCensor VK' },
                h('header', {}, h('b', {}, 'FckCensor VK'), h('button', { class: 'ghost', title: 'Закрыть (Esc)', onClick: close }, '✕')),
                h(
                    'nav',
                    { role: 'tablist' },
                    tabs.map(([id, label]) =>
                        h(
                            'button',
                            {
                                role: 'tab',
                                'aria-selected': String(tab === id),
                                onClick: () => {
                                    tab = id
                                    render()
                                },
                            },
                            label,
                        ),
                    ),
                ),
                tab === 'edit' ? editTab() : tab === 'mine' ? mineTab() : seenTab(),
            ),
        )
    }

    // ---------------- Editor tab ----------------
    function editTab() {
        const status = h('div', { class: 'status' })
        const say = (text, kind = '') => {
            status.className = 'status ' + kind
            status.textContent = text
        }
        const keyInput = h('input', { type: 'text', placeholder: '-2001234567_456239017 или ссылка на трек', value: draftKey })
        const info = h('div', { class: 'hint info' })
        const title = h('input', { type: 'text', maxlength: 512 })
        const artist = h('input', { type: 'text', maxlength: 512 })
        const subtitle = h('input', { type: 'text', maxlength: 512 })
        const cover = h('input', { type: 'url', placeholder: 'https://…/cover.jpg' })
        const url = h('input', { type: 'url', placeholder: 'https://…/audio.mp3 (только https)' })
        const file = h('input', { type: 'file', accept: 'audio/*' })
        const duration = h('input', { type: 'number', min: 1, max: 86400, placeholder: 'сек, определится само по файлу' })
        const ignore = h('input', { type: 'checkbox' })
        const keepAudio = { value: false }
        const fileNote = h('div', { class: 'hint note' })
        const del = h('button', { class: 'danger' }, 'Убрать мою подмену')

        function fill() {
            const key = parseTrackRef(keyInput.value)
            const mine = key ? local.get(key) : null
            const remote = key ? store.getRemote(key) : null
            const seen = key ? getSeen().find(s => s.key === key) : null
            const isPlaying = !!(playingTrack && key && playingTrack.key === key)
            const meta = seen || (isPlaying ? playingTrack : null)
            const base = mine?.patch ?? {}
            title.value = base.title ?? ''
            artist.value = base.artist ?? ''
            subtitle.value = base.subtitle ?? ''
            cover.value = base.covers?.[0] ?? ''
            url.value = mine?.audio ? '' : (base.url ?? '')
            duration.value = base.durationSec ?? ''
            ignore.checked = !!base.ignoreRemote
            keepAudio.value = !!mine?.audio
            fileNote.textContent = mine?.audio ? `Сохранён файл: ${mine.audio.name}. Выберите другой, чтобы заменить.` : ''
            file.value = ''
            del.disabled = !mine
            const parts = []
            if (meta) parts.push(`${isPlaying ? 'Сейчас играет' : 'Оригинал'}: ${decodeEntities(meta.title)} — ${decodeEntities(meta.artist)}`)
            if (remote) parts.push('Для этого трека есть подмена из общего списка')
            info.textContent = parts.join(' · ') || (key ? 'Трек пока не встречался на странице — это нормально.' : '')
            if (meta && !title.value) title.placeholder = decodeEntities(meta.title)
            if (meta && !artist.value) artist.placeholder = decodeEntities(meta.artist)
        }
        let lastKey = parseTrackRef(draftKey)
        keyInput.addEventListener('change', () => {
            const key = parseTrackRef(keyInput.value)
            if (key) keyInput.value = key
            if (key === lastKey) return // nothing to reload: keeps whatever the user already typed
            lastKey = key
            draftKey = key ?? keyInput.value
            fill()
        })
        file.addEventListener('change', async () => {
            const f = file.files?.[0]
            if (!f) return
            keepAudio.value = false
            url.value = ''
            const blobUrl = URL.createObjectURL(f)
            const seconds = await audioDuration(blobUrl)
            URL.revokeObjectURL(blobUrl)
            if (seconds && !duration.value) duration.value = String(seconds)
            fileNote.textContent = `Выбран файл: ${f.name}${seconds ? `, ${seconds} с` : ''}`
        })

        const save = h('button', { class: 'primary' }, 'Сохранить')
        save.addEventListener('click', async () => {
            const key = parseTrackRef(keyInput.value)
            if (!key) return say('Укажите ID трека (вид -2001_456) или ссылку на него.', 'err')
            const f = file.files?.[0] ?? null
            const result = await local.save(
                key,
                {
                    title: title.value,
                    artist: artist.value,
                    subtitle: subtitle.value,
                    cover: cover.value || undefined,
                    url: f ? undefined : url.value || undefined,
                    durationSec: duration.value ? Number(duration.value) : undefined,
                    ignoreRemote: ignore.checked,
                },
                { file: f, keepAudio: keepAudio.value },
            )
            if (!result.ok) return say(result.error, 'err')
            draftKey = key
            say('Сохранено. Чтобы увидеть изменения в уже открытом списке, обновите раздел страницы.', 'ok')
            del.disabled = false
        })
        del.addEventListener('click', async () => {
            const key = parseTrackRef(keyInput.value)
            if (!key) return
            await local.remove(key)
            fill()
            say('Подмена удалена, трек вернулся к оригиналу.', 'ok')
        })

        const report = h('button', {}, 'Сообщить о цензуре')
        report.addEventListener('click', async () => {
            let key = parseTrackRef(keyInput.value)
            if (!key && typeof getCurrentTrack === 'function') {
                const cur = await getCurrentTrack()
                if (cur?.key) {
                    playingTrack = cur
                    key = cur.key
                    keyInput.value = cur.key
                    draftKey = cur.key
                    lastKey = cur.key
                    fill()
                }
            }
            if (!key) return say('Включите трек в ВК или укажите его ID / ссылку (вид -2001_456).', 'err')
            const seen = getSeen().find(x => x.key === key)
            const meta = seen || (playingTrack && playingTrack.key === key ? playingTrack : null)
            const link = censorshipIssueUrl({
                key,
                title: meta ? decodeEntities(meta.title) : title.value,
                artist: meta ? decodeEntities(meta.artist) : artist.value,
                inList: !!store.getRemote(key),
                version: chrome.runtime.getManifest().version,
            })
            window.open(link, '_blank', 'noopener')
            say('Открыта страница GitHub с готовой заявкой: проверьте текст и нажмите «Submit new issue» (нужен вход в GitHub).', 'ok')
        })

        queueMicrotask(fill)
        return h(
            'section',
            {},
            h('label', {}, 'Трек', keyInput),
            info,
            h('label', {}, 'Название', title),
            h('label', {}, 'Исполнитель', artist),
            h('label', {}, 'Подзаголовок (необязательно)', subtitle),
            h('label', {}, 'Обложка (ссылка, необязательно)', cover),
            h('label', {}, 'Аудио: ссылка', url),
            h('label', {}, 'или файл с компьютера', file),
            fileNote,
            h('label', {}, 'Длительность, сек', duration),
            h('label', {}, h('span', {}, ignore, 'Не применять подмену из общего списка для этого трека')),
            h('div', { class: 'row' }, save, del),
            h('div', { class: 'row' }, report),
            h('div', { class: 'hint' }, 'Не нашли замену к трекам с блюром? «Сообщить о цензуре» откроет готовую заявку в репозитории расширения: после проверки замена появится у всех.'),
            status,
        )
    }

    // ---------------- My overrides tab ----------------
    function mineTab() {
        const status = h('div', { class: 'status' })
        if (flash) {
            status.className = 'status ' + flash.kind
            status.textContent = flash.text
            flash = null
        }
        const items = local.list()
        const importInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true })
        importInput.addEventListener('change', async () => {
            const f = importInput.files?.[0]
            if (!f) return
            try {
                const { imported, rejected } = await local.importJson(JSON.parse(await f.text()))
                flash = { text: `Импортировано: ${imported}${rejected ? `, пропущено: ${rejected}` : ''}`, kind: 'ok' }
                render()
            } catch {
                status.className = 'status err'
                status.textContent = 'Не удалось прочитать файл (нужен JSON).'
            }
        })
        const exportBtn = h(
            'button',
            {
                onClick: () => {
                    const blob = new Blob([JSON.stringify(local.exportJson(), null, 2)], { type: 'application/json' })
                    const a = h('a', { href: URL.createObjectURL(blob), download: 'fckcensor-vk-overrides.json' })
                    a.click()
                    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
                },
            },
            'Экспорт',
        )
        return h(
            'section',
            {},
            items.length
                ? h(
                      'ul',
                      {},
                      items.map(r =>
                          h(
                              'li',
                              {},
                              h(
                                  'div',
                                  { class: 't' },
                                  h('div', {}, `${r.patch.title ?? '(название без изменений)'}${r.patch.artist ? ' — ' + r.patch.artist : ''}`),
                                  h('small', {}, r.key + (r.audio ? ' · свой файл' : r.patch.url ? ' · аудио по ссылке' : '')),
                              ),
                              h(
                                  'div',
                                  { class: 'row' },
                                  h('button', { onClick: () => open(r.key) }, 'Изменить'),
                                  h(
                                      'button',
                                      {
                                          class: 'danger',
                                          onClick: async () => {
                                              await local.remove(r.key)
                                              render()
                                          },
                                      },
                                      'Удалить',
                                  ),
                              ),
                          ),
                      ),
                  )
                : h('div', { class: 'hint' }, 'Пока нет своих подмен.'),
            h('div', { class: 'row' }, exportBtn, h('button', { onClick: () => importInput.click() }, 'Импорт'), importInput),
            h('div', { class: 'hint' }, 'В экспорт попадают только текстовые поля и ссылки; сами аудиофайлы не экспортируются. Файл подходит и как список подмен.'),
            status,
        )
    }

    // ---------------- Recently seen tab ----------------
    function seenTab() {
        const seen = getSeen()
        return h(
            'section',
            {},
            seen.length
                ? h(
                      'ul',
                      {},
                      seen.slice(0, 100).map(s =>
                          h(
                              'li',
                              {},
                              h(
                                  'div',
                                  { class: 't' },
                                  h('div', {}, `${decodeEntities(s.title)} — ${decodeEntities(s.artist)}`),
                                  h('small', {}, s.key, ' ', local.has(s.key) ? h('span', { class: 'badge' }, 'моя подмена') : store.getRemote(s.key) ? h('span', { class: 'badge' }, 'из списка') : null),
                              ),
                              h('button', { onClick: () => open(s.key) }, 'Подменить'),
                          ),
                      ),
                  )
                : h('div', { class: 'hint' }, 'Здесь появятся треки, которые страница ВК загрузила после установки расширения. Откройте «Музыку» или плейлист и вернитесь сюда.'),
        )
    }

    /** Called by the content script when new tracks were reported; keeps an open "Recent" tab current. */
    function onSeen() {
        if (host && tab === 'seen') render()
    }

    return { open, close, onSeen }
}
