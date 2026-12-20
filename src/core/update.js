// Self-update of the unpacked extension from GitHub: the pure parts (versions, changelog, picking the package out of the archive).
// The repository is fixed in the code: the update source is not something the page or a setting may change.

export const UPDATE_REPO = 'vampirelol1/F_ckCencorVK'
export const UPDATE_BRANCH = 'main'
/** Folder of the repository that holds the ready-to-load extension (the build output). */
export const PACKAGE_DIR = 'extension'

export const rawUrl = (path, repo = UPDATE_REPO, branch = UPDATE_BRANCH) => `https://raw.githubusercontent.com/${repo}/${branch}/${path}`
export const archiveUrl = (repo = UPDATE_REPO, branch = UPDATE_BRANCH) => `https://github.com/${repo}/archive/refs/heads/${branch}.zip`

/** @returns {number} >0 when a is newer than b. Versions are "1.2.3" (missing parts count as 0); anything else compares as 0.0.0. */
export function compareVersions(a, b) {
    const parse = v => (typeof v === 'string' && /^\d+(?:\.\d+){0,3}$/.test(v.trim()) ? v.trim().split('.').map(Number) : [0])
    const x = parse(a)
    const y = parse(b)
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const d = (x[i] || 0) - (y[i] || 0)
        if (d) return d
    }
    return 0
}

/**
 * CHANGELOG.md has sections "## 0.4.0 — 2026-12-20" followed by "- line" items.
 * @returns {{version:string, date:string, lines:string[]}[]} the sections newer than `current` and not newer than `latest`, newest first
 */
export function parseChangelog(text, current, latest) {
    if (typeof text !== 'string') return []
    const sections = []
    let now = null
    for (const raw of text.split(/\r?\n/)) {
        const head = raw.match(/^##\s+\[?v?(\d+(?:\.\d+){0,3})\]?\s*(?:[—–-]\s*(.*))?$/)
        if (head) {
            now = { version: head[1], date: (head[2] || '').trim().slice(0, 40), lines: [] }
            sections.push(now)
            continue
        }
        const item = raw.match(/^\s*[-*]\s+(.+)$/)
        if (now && item && now.lines.length < 30) now.lines.push(item[1].trim().slice(0, 300))
    }
    return sections.filter(s => compareVersions(s.version, current) > 0 && compareVersions(s.version, latest) <= 0).sort((a, b) => compareVersions(b.version, a.version)).slice(0, 12)
}

const REQUIRED = ['manifest.json', 'background.js', 'content.js', 'inject.js', 'popup.html', 'popup.js']

/**
 * Takes the files of the whole repository archive ("<repo>-main/extension/...") and returns only the extension's files by their path inside it.
 * Throws a message in Russian when the package is not what the extension expects.
 * @param {Map<string, Uint8Array>} entries
 * @param {{name?:string, version:string}} current manifest of the running extension
 * @returns {{version:string, files:{path:string, bytes:Uint8Array}[]}}
 */
export function pickPackage(entries, current) {
    const prefixes = new Set()
    for (const path of entries.keys()) {
        const m = path.match(new RegExp(`^([^/]+)/${PACKAGE_DIR}/manifest\\.json$`))
        if (m) prefixes.add(m[1])
    }
    if (prefixes.size !== 1) throw new Error(`В архиве нет папки «${PACKAGE_DIR}» с расширением`)
    const root = `${[...prefixes][0]}/${PACKAGE_DIR}/`
    const files = []
    for (const [path, bytes] of entries) if (path.startsWith(root)) files.push({ path: path.slice(root.length), bytes })
    for (const need of REQUIRED) if (!files.some(f => f.path === need)) throw new Error(`В пакете не хватает файла ${need}`)
    let manifest
    try {
        manifest = JSON.parse(new TextDecoder().decode(files.find(f => f.path === 'manifest.json').bytes))
    } catch {
        throw new Error('manifest.json в пакете не читается')
    }
    if (manifest.manifest_version !== 3 || typeof manifest.version !== 'string') throw new Error('Это не пакет расширения')
    if (current?.name && manifest.name !== current.name) throw new Error('Пакет от другого расширения')
    if (current?.version && compareVersions(manifest.version, current.version) <= 0) throw new Error(`В пакете версия ${manifest.version}, она не новее установленной`)
    return { version: manifest.version, files }
}
