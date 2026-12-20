// Small text helpers shared by every part of the extension.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Escape text for insertion into HTML (VK's legacy web client renders titles via innerHTML). */
export function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ESC[c])
}

const NAMED = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'" }

/** Decode the entities that can appear inside an HTML attribute value. One pass, never double-decodes. */
export function decodeEntities(s) {
    if (s.indexOf('&') === -1) return s
    return s.replace(/&(?:(quot|amp|lt|gt|apos)|#(\d{1,7})|#x([0-9a-fA-F]{1,6}));/g, (m, name, dec, hex) => {
        if (name) return NAMED[name]
        const cp = dec ? Number(dec) : parseInt(hex, 16)
        return cp > 0x10ffff ? m : String.fromCodePoint(cp)
    })
}

/** Encode a string for use inside an HTML attribute delimited by `quote`. */
export function encodeAttr(s, quote) {
    return s.replace(/[&<>]/g, c => ESC[c]).split(quote).join(quote === '"' ? '&quot;' : '&#39;')
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/g

/** Remove control characters and trim. */
export function cleanText(s) {
    return String(s).replace(CONTROL, '').trim()
}

/** Compare dotted numeric versions: -1, 0, 1. Missing parts count as 0. */
export function compareVersions(a, b) {
    const pa = String(a).split('.').map(n => parseInt(n, 10) || 0)
    const pb = String(b).split('.').map(n => parseInt(n, 10) || 0)
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] || 0) - (pb[i] || 0)
        if (d) return d < 0 ? -1 : 1
    }
    return 0
}
