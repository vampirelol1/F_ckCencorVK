// A small sign after the title of a track whose audio the extension replaced (like the labels of Yandex Music).
// It is part of the title text, so it shows everywhere VK draws the title (lists, player, search) in either of VK's interfaces.

export const MARK = ' \u21C4' // " ⇄"

export function marked(title) {
    return typeof title === 'string' && title && !title.endsWith(MARK) ? title + MARK : title
}

export function unmarked(title) {
    return typeof title === 'string' && title.endsWith(MARK) ? title.slice(0, -MARK.length) : title
}
