// Pure view-state calculation for the extension popup (so it can be unit-tested in Node).

import { isListReady } from './settings.js'

/**
 * Compute all dynamic UI labels and states shown in the popup header, tab bar and first-launch card.
 * @param {{settings?:object, remoteMeta?:object|null, yandexMeta?:object|null, tabStatus?:object|null, justUpdated?:boolean, updating?:boolean}} input
 */
export function popupViewState({ settings = null, remoteMeta = null, yandexMeta = null, tabStatus = null, justUpdated = false, updating = false } = {}) {
    const enabled = settings?.enabled !== false
    const hasRemoteList = Boolean(settings?.listUrl)
    const listReady = isListReady({ settings, remoteMeta, yandexMeta })
    const needsSetup = Boolean(hasRemoteList && !listReady)
    const running = Boolean(yandexMeta?.running || updating)

    let pill
    if (!enabled) pill = { state: 'off', text: 'выключено' }
    else if (running) pill = { state: 'warn', text: 'загрузка…' }
    else if (needsSetup) pill = { state: 'warn', text: 'нужна настройка' }
    else if (settings?.lite) pill = { state: 'on', text: 'упрощённый' }
    else pill = { state: 'on', text: 'работает' }

    const listHeading = needsSetup ? 'Первый запуск' : 'Автозамена по списку'
    const updateButton = {
        text: running
            ? needsSetup
                ? 'Запускаю…'
                : 'Обновляю…'
            : needsSetup
              ? 'Включить (загрузить список и названия)'
              : 'Обновить список и названия',
        primary: needsSetup,
        disabled: running,
    }

    const done = Number(yandexMeta?.done) || 0
    const todo = Number(yandexMeta?.todo) || 0
    const progress = {
        visible: running,
        percent: running && todo > 0 ? Math.min(100, Math.max(0, Math.round((done / todo) * 100))) : null,
    }

    let setupNote = { visible: false, kind: '', text: '' }
    if (hasRemoteList) {
        if (running) setupNote = { visible: true, kind: 'warn', text: 'Дождитесь окончания загрузки, затем обновите вкладку ВК (F5).' }
        else if (needsSetup) setupNote = { visible: true, kind: '', text: 'После нажатия дождитесь конца загрузки (~15 сек), затем обновите вкладку ВК (F5).' }
        else if (justUpdated) setupNote = { visible: true, kind: 'ok', text: 'Готово! Обновите вкладку ВК (F5), чтобы треки заработали.' }
    }

    let tabBar = { visible: false, kind: '', text: '', showReload: false, reloadLabel: '' }
    if (enabled && !needsSetup && !running && tabStatus?.ok) {
        if (justUpdated) {
            tabBar = { visible: true, kind: 'warn', text: 'База обновлена — перезагрузите вкладку ВК', showReload: true, reloadLabel: 'Обновить' }
        } else if (!tabStatus.pageReady) {
            tabBar = { visible: true, kind: 'warn', text: 'Обновите вкладку ВК, чтобы заработало', showReload: true, reloadLabel: 'Обновить' }
        } else {
            const total = (Number(tabStatus.patched) || 0) + (Number(tabStatus.inserted) || 0)
            tabBar = {
                visible: true,
                kind: 'ok',
                text: total > 0 ? `На этой вкладке ВК работает · подмен: ${total}` : 'На этой вкладке ВК работает',
                showReload: false,
                reloadLabel: '',
            }
        }
    }

    return { listReady, needsSetup, running, pill, listHeading, updateButton, openPrimary: !needsSetup, progress, setupNote, tabBar }
}
