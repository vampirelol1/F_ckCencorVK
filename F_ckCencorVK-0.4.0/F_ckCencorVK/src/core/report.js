// Turns the diagnostics snapshot into text the user can paste. Pure, unit-tested. No ids or query strings; titles only of tracks VK greys out or that nearly matched the list.

const line = (k, v) => `${k}: ${v}`

export function formatReport({ version, settings, page, content, yandex, list }) {
    const out = []
    out.push(`FckCensor VK ${version} — отчёт диагностики`)
    out.push('')
    out.push('# Расширение')
    out.push(line('включено', settings.enabled), line('упрощённый режим', settings.lite), line('диагностика (чтение посторонних ответов)', settings.debug), line('подмена по названию', settings.nameMatch))
    out.push(line('шаблон URL', settings.jsonPattern), line('позиции полей', JSON.stringify(settings.index)))
    if (list) out.push(line('список', `${list.kind || '?'}, записей ${list.count ?? 0}${list.error ? `, ошибка: ${list.error}` : ''}`))
    if (yandex) out.push(line('имена от Яндекса', `треков ${yandex.total ?? 0}, с известным названием ${yandex.matchable ?? 0}${yandex.error ? `, ошибка: ${yandex.error}` : ''}`))
    out.push('')
    if (!page) {
        out.push('# Страница', 'Страница не ответила (откройте vk.ru, обновите вкладку и повторите).')
        return out.join('\n')
    }
    out.push('# Страница', line('адрес', page.page), line('скрипт расширения принял настройки', page.state ? 'да' : 'нет'))
    if (page.state) out.push(line('в странице', `подмен ${page.state.patches}, имён ${page.state.names}`))
    if (content) out.push(line('виден расширению', `треков показано ${content.seen}, локальных подмен ${content.local}`))
    out.push(line('трек-массивов, найдено/подменено', `${page.engine?.found ?? 0}/${page.engine?.patched ?? 0}`))
    out.push(line('элементов data-audio в DOM', page.dataAudioElements), line('элементов <audio>', (page.audioElements || []).join(' | ') || 'нет'))
    out.push(line('медиазапросы', (page.mediaRequests || []).join(' | ') || 'не замечено'))
    out.push(line('другие хосты (по числу запросов)', JSON.stringify(page.foreignHosts || {})))
    out.push('', '# Треки ВК, чьё название есть в списке, но которые не подошли (название и исполнитель — из ВК и из списка)')
    const misses = page.nameMisses || []
    if (!misses.length) out.push('нет: ни одно название из ВК не совпало с названием из списка (или диагностика была выключена при загрузке страницы)')
    for (const m of misses) {
        const list = m.list.map(l => `[${l.artists.join(', ')}${l.durationSec ? `, ${l.durationSec} с` : ''}]`).join(' ')
        out.push(`ВК: «${m.vk.title}» — ${m.vk.artist}, ${m.vk.durationSec} с   список: ${list}`)
    }
    out.push('', '# Что подменило расширение (поля; адрес звука до → после)')
    if (!(page.patchedSamples || []).length) out.push('ничего: ни один трек не был изменён')
    for (const p of page.patchedSamples || []) out.push(`${p.key}: ${p.fields.join(', ')}; url ${p.urlBefore} → ${p.urlAfter}`)
    for (const r of page.restricted || []) {
        out.push('', `# Серые треки: ${r.name} — ${r.n} шт., из них нашлось в списке подмен ${r.matched}; обычных ${r.ok} шт. (только имена полей и числа/флаги)`)
        out.push(`есть только у этих: ${r.onlyBad.join(', ') || '—'}`)
        out.push(`есть только у обычных: ${r.onlyOk.join(', ') || '—'}`)
        out.push(...(r.differ.length ? r.differ.map(d => `отличается: ${d}`) : ['отличающихся значений нет']))
        for (const x of r.samples || []) {
            const inList = x.matched ? 'ПОДОШЁЛ' : x.list === undefined ? 'список названий не загружен' : x.list ? `название есть в списке, но не подошло: ${x.list.map(l => `[${l.artists.join(', ')}${l.durationSec ? `, ${l.durationSec} с` : ''}]`).join(' ')}` : 'такого названия в списке нет'
            const near = x.near ? `\n      у этого артиста в списке ${x.near.total} треков; близкие по длине: ${x.near.near.map(t => `«${t.title}» ${t.durationSec} с`).join(', ') || 'нет'}` : ''
            out.push(`  «${x.title}» — ${x.artist}, ${x.durationSec} с, content_restricted=${x.flag ?? '-'}: ${inList}${near}`)
        }
    }
    out.push('', '# Треки, которые плеер берёт из reload_audios (положение «слот: вид адреса .m3u8» и не подошедшие треки известных артистов)')
    out.push(line('слоты с адресом .m3u8', JSON.stringify(page.hlsSlots || {})))
    if (!(page.arrayMisses || []).length) out.push('не подошедших треков известных артистов: нет')
    for (const m of page.arrayMisses || []) out.push(`  «${m.title}» — ${m.artist}, ${m.durationSec} с: не подошёл; у артиста в списке ${m.near.total} треков, близкие по длине: ${m.near.near.map(t => `«${t.title}» ${t.durationSec} с`).join(', ') || 'нет'}`)
    if ((page.masked || []).length) {
        out.push('', '# Названия со звёздочками (ВК скрыл мат): удалось ли вернуть настоящее')
        for (const m of page.masked) {
            const same = m.sameLetter?.length ? `\n      в списке у артиста на ту же букву: ${m.sameLetter.map(t => `«${t.title}»${t.album ? ` (альбом «${t.album}»)` : ''} ${t.durationSec || '?'} с`).join(', ')}` : ''
            out.push(`  ${m.kind}: «${m.title}» — ${m.artist}${m.durationSec ? `, ${m.durationSec} с` : ''}: ${m.restored ? 'восстановлено' : 'не восстановлено'}${m.restored ? '' : same}`)
        }
    }
    if ((page.rows || []).length) out.push('', '# Как страница рисует строки (элемент.классы, при необычных значениях opacity / filter; от текста наружу)', ...page.rows)
    out.push('', `# Вставленные треки: добавлено в ответы ВК ${page.inserted ?? 0}; запросы ВК, где они упоминаются: ${JSON.stringify(page.fakeRequests || {})}`)
    for (const [path, note] of Object.entries(page.insertNotes || {})) out.push(`  вставка в ${path}: ${note}`)
    out.push('', '# Воспроизведение (что плеер ВК включал; error — код ошибки медиа, 4 = источник не поддерживается)')
    if (!(page.media || []).length) out.push('не замечено (включите трек ПОСЛЕ обновления страницы с включённой диагностикой)')
    for (const m of page.media || []) out.push(`${m.tag}: ${m.src}${m.from ? ` — ${m.from}` : ''}${m.durationSec !== undefined ? `, длительность ${m.durationSec} с` : ''}${m.error !== undefined ? `  error=${m.error}` : ''}`)
    if (page.objectUrls) out.push(line('blob-адреса, созданные самой страницей', `MediaSource ×${page.objectUrls.mediaSource}, файлов ×${page.objectUrls.blob}`))
    if (page.foreignKinds && Object.keys(page.foreignKinds).length) out.push(line('чужие хосты по типу файла', JSON.stringify(page.foreignKinds)))
    out.push(line('заблокировано политикой безопасности страницы (хост и правило)', Object.keys(page.blockedByPolicy || {}).length ? JSON.stringify(page.blockedByPolicy) : 'ничего'))
    out.push('', '# Последние запросы по порядку (секунды с загрузки страницы)')
    out.push(...((page.timeline || []).slice(-40)))
    out.push('', '# Запросы к ВК (адрес без параметров; n — сколько раз; read — разбирались ли; found/patched — найдено/подменено треков)')
    const rows = [...(page.endpoints || [])].sort((a, b) => (b.sniff?.objects || 0) + b.found - ((a.sniff?.objects || 0) + a.found) || b.n - a.n)
    for (const e of rows.slice(0, 60)) {
        let text = `${e.path}  n=${e.n} read=${e.read ? 'да' : 'нет'} found=${e.found} patched=${e.patched}`
        if (e.blocks) text += `\n    блоки каталога: ${e.blocks}`
        if (e.streams) text += `\n    audio_streams (виды потоков): ${e.streams}`
        if (e.shape) text += `\n    структура ответа: ${e.shape}`
        if (e.methods && e.methods.length) text += `\n    методы внутри запроса: ${e.methods.join(', ')}`
        if (e.sniff && e.sniff.urlBearing) text += `\n    объектов с адресом звука без названия: ${e.sniff.urlBearing}; поля: ${JSON.stringify(e.sniff.urlKeys)}`
        if (e.sniff && (e.sniff.objects || e.sniff.arrays)) {
            text += `\n    похожих на трек: объектов ${e.sniff.objects}, из них принято ${e.sniff.accepted}, массивов ${e.sniff.arrays}, url=${e.sniff.sampleUrl ?? '-'}`
            if (e.sniff.sampleKeys) text += `\n    поля принятого: ${JSON.stringify(e.sniff.sampleKeys)}`
            if (e.sniff.rejectedKeys) text += `\n    поля НЕ принятого: ${JSON.stringify(e.sniff.rejectedKeys)}`
        }
        out.push(text)
    }
    if (!rows.length) out.push('(запросов к ВК не замечено: откройте «Музыку» уже ПОСЛЕ обновления вкладки)')
    return out.join('\n')
}
