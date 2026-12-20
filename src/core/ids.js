// A VK track is identified by "<ownerId>_<audioId>", for example "-2001234567_456239017".

const KEY_RE = /^-?\d{1,20}_\d{1,20}$/

export function isTrackKey(value) {
    return typeof value === 'string' && KEY_RE.test(value)
}

export function trackKey(owner, id) {
    const key = `${owner}_${id}`
    return isTrackKey(key) ? key : null
}

const REF_RE = /(-?\d{1,20})_(\d{1,20})/

/**
 * Extract a track key from whatever the user pasted:
 * "-2001_456", "https://vk.ru/audio-2001_456", "vk.com/audio-2001_456_abcdef", ...
 */
export function parseTrackRef(input) {
    if (typeof input !== 'string') return null
    const m = REF_RE.exec(input.trim())
    return m ? `${m[1]}_${m[2]}` : null
}
