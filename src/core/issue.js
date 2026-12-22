// "Сообщить о цензуре": a ready-made issue in the extension's GitHub repository. The person only presses a button on GitHub,
// nothing is sent by the extension itself.

import { UPDATE_REPO } from './update.js'

const clip = (text, n) => String(text ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, n)

/**
 * @param {{key:string, title?:string, artist?:string, inList?:boolean, version?:string}} t
 * @returns {string} address of GitHub's "new issue" page with the form filled in
 */
export function censorshipIssueUrl(t, repo = UPDATE_REPO) {
    const who = clip(t.artist, 120)
    const name = clip(t.title, 160)
    const head = [who, name].filter(Boolean).join(' — ') || t.key
    const body = [
        '### Трек в ВК',
        `${head}`,
        `Ссылка: https://vk.ru/audio${t.key}`,
        `ID: \`${t.key}\``,
        '',
        '### Что не так (оставьте нужное)',
        '- название закрыто звёздочками',
        '- звук с блюром (цензурная версия)',
        '- трек серый, недоступен',
        '',
        '### Нормальная версия (по возможности)',
        'Ссылка на трек в Яндекс Музыке или прямая https-ссылка на файл:',
        '',
        '',
        '### Служебное',
        `Версия расширения: ${clip(t.version, 20) || '?'}; в общем списке уже есть: ${t.inList ? 'да' : 'нет'}`,
    ].join('\n')
    const params = new URLSearchParams({ title: `Цензура: ${head}`.slice(0, 200), body })
    return `https://github.com/${repo}/issues/new?${params.toString()}`
}
