// Self-update of the unpacked extension from GitHub: the pure parts (versions, changelog, picking the package out of the archive).
// The repository is fixed in the code: the update source is not something the page or a setting may change.

export const UPDATE_REPO = 'vampirelol1/F_ckCencorVK'
export const UPDATE_BRANCH = 'main'
/** Folder of the repository that holds the ready-to-load extension (the build output). */
export const PACKAGE_DIR = 'extension'
/** Single archive file in GitHub Releases or repository root for effortless uploads and updates. */
export const ZIP_FILE = 'F_ckCencorVK.zip'
/** Legacy single archive filename kept as a fallback. */
export const LEGACY_ZIP_FILE = 'extension.zip'

export const rawUrl = (path, repo = UPDATE_REPO, branch = UPDATE_BRANCH) => `https://raw.githubusercontent.com/${repo}/${branch}/${path}`
export const archiveUrl = (repo = UPDATE_REPO, branch = UPDATE_BRANCH) => `https://github.com/${repo}/archive/refs/heads/${branch}.zip`
export const packageZipUrl = (repo = UPDATE_REPO, branch = UPDATE_BRANCH) => rawUrl(ZIP_FILE, repo, branch)
export const latestReleaseApiUrl = (repo = UPDATE_REPO) => `https://api.github.com/repos/${repo}/releases/latest`
export const latestReleaseZipUrl = (repo = UPDATE_REPO, file = ZIP_FILE) => `https://github.com/${repo}/releases/latest/download/${file}`

/** Extracts a version string like "0.5.0" from a GitHub Release tag_name (or name fallback). */
export function releaseVersion(release) {
    const raw = String(release?.tag_name || release?.name || '').trim()
    const match = raw.match(/(\d+(?:\.\d+){1,3})/)
    return match ? match[1] : ''
}

const VK_RELEASE_ZIP_RE = /^f_?ckcen[cs]or.*vk.*\.zip$/i

/**
 * Picks the extension ZIP asset from a GitHub Release JSON object.
 * Priority: exact ZIP_FILE -> F_ckCencorVK*.zip -> legacy extension.zip -> sole .zip asset.
 * @returns {{name:string, url:string, size:number}|null}
 */
export function pickReleaseAsset(release) {
    const assets = Array.isArray(release?.assets) ? release.assets : []
    const zips = assets.filter(
        a =>
            a &&
            typeof a.name === 'string' &&
            /\.zip$/i.test(a.name) &&
            typeof a.browser_download_url === 'string' &&
            /^https:\/\//i.test(a.browser_download_url),
    )
    if (!zips.length) return null
    const targetLower = ZIP_FILE.toLowerCase()
    const legacyLower = LEGACY_ZIP_FILE.toLowerCase()
    const chosen =
        zips.find(a => a.name.toLowerCase() === targetLower) ||
        zips.find(a => VK_RELEASE_ZIP_RE.test(a.name)) ||
        zips.find(a => a.name.toLowerCase() === legacyLower) ||
        (zips.length === 1 ? zips[0] : null)
    if (!chosen) return null
    return { name: chosen.name, url: chosen.browser_download_url, size: Number(chosen.size) || 0 }
}

/** Converts a GitHub Release markdown description into a changelog section array for the popup. */
export function parseReleaseBody(body, version, publishedAt = '') {
    if (typeof body !== 'string' || !body.trim()) return []
    const rawLines = body.split(/\r?\n/)
    const bullets = []
    const fallbackLines = []
    for (const raw of rawLines) {
        const trimmed = raw.trim()
        if (!trimmed) continue
        const bullet = trimmed.match(/^[-*]\s+(.+)$/)
        if (bullet) {
            if (bullets.length < 30) bullets.push(bullet[1].trim().slice(0, 300))
            continue
        }
        const cleaned = trimmed.replace(/^#+\s+/, '').trim()
        if (cleaned && fallbackLines.length < 30) fallbackLines.push(cleaned.slice(0, 300))
    }
    const lines = bullets.length ? bullets : fallbackLines
    if (!lines.length) return []
    const date = typeof publishedAt === 'string' ? publishedAt.slice(0, 10) : ''
    return [{ version: String(version || '').trim(), date, lines }]
}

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
 * Picks the extension's files out of a zip archive. Supports all common layouts:
 *   1. root-level files (`manifest.json`, `background.js`, ...);
 *   2. a single top-level folder (`extension/manifest.json` or any folder name);
 *   3. GitHub repo archive (`<repo>-main/extension/manifest.json`).
 * Also extracts optional `CHANGELOG.md` text without including it in the installed `files`.
 * @param {Map<string, Uint8Array>} entries
 * @param {{name?:string, version:string}} current manifest of the running extension
 * @param {{allowOlder?:boolean}} [opts]
 * @returns {{version:string, files:{path:string, bytes:Uint8Array}[], changelog:string}}
 */
export function pickPackage(entries, current, { allowOlder = false } = {}) {
    const manifests = []
    for (const path of entries.keys()) {
        if (path === 'manifest.json' || path.endsWith('/manifest.json')) manifests.push(path)
    }
    if (!manifests.length) throw new Error('В архиве нет manifest.json с расширением')
    let chosen = ''
    if (manifests.length === 1) {
        chosen = manifests[0]
    } else {
        const pkgMatches = manifests.filter(p => p === `${PACKAGE_DIR}/manifest.json` || p.endsWith(`/${PACKAGE_DIR}/manifest.json`))
        if (pkgMatches.length === 1) chosen = pkgMatches[0]
        else throw new Error(`В архиве несколько manifest.json и нет однозначной папки «${PACKAGE_DIR}»`)
    }
    const root = chosen.slice(0, -'manifest.json'.length)
    const files = []
    for (const [path, bytes] of entries) {
        if (!path.startsWith(root)) continue
        const rel = path.slice(root.length)
        if (!rel || rel === 'CHANGELOG.md') continue
        files.push({ path: rel, bytes })
    }
    for (const need of REQUIRED) if (!files.some(f => f.path === need)) throw new Error(`В пакете не хватает файла ${need}`)
    let manifest
    try {
        manifest = JSON.parse(new TextDecoder().decode(files.find(f => f.path === 'manifest.json').bytes))
    } catch {
        throw new Error('manifest.json в пакете не читается')
    }
    if (manifest.manifest_version !== 3 || typeof manifest.version !== 'string') throw new Error('Это не пакет расширения')
    if (current?.name && manifest.name !== current.name) throw new Error('Пакет от другого расширения')
    if (!allowOlder && current?.version && compareVersions(manifest.version, current.version) <= 0) {
        throw new Error(`В пакете версия ${manifest.version}, она не новее установленной`)
    }
    const parent = root ? root.replace(/[^/]+\/$/, '') : ''
    const changelogEntry = entries.get(`${root}CHANGELOG.md`) || entries.get(`${parent}CHANGELOG.md`) || entries.get('CHANGELOG.md')
    const changelog = changelogEntry ? new TextDecoder('utf-8').decode(changelogEntry) : ''
    return { version: manifest.version, files, changelog }
}
