// Update of the extension from GitHub: checks the repository once an hour, downloads a newer package, and, when the folder of the
// extension is already allowed for writing, installs it and reloads. Otherwise the popup offers "Установить" (see update/update.js).

import { checkFolder, installFiles } from '../core/fsinstall.js'
import {
    archiveUrl,
    compareVersions,
    latestReleaseApiUrl,
    latestReleaseZipUrl,
    LEGACY_ZIP_FILE,
    packageZipUrl,
    parseChangelog,
    parseReleaseBody,
    pickPackage,
    pickReleaseAsset,
    rawUrl,
    releaseVersion,
    ZIP_FILE,
} from '../core/update.js'
import { clearStaged, getFolder, getStaged, putStaged } from '../core/updatestore.js'
import { readZip } from '../core/zip.js'

export const UPDATE_ALARM = 'fckcensor-vk-selfupdate'
const MAX_TEXT = 200_000
const MAX_ZIP = 20 * 1024 * 1024

// The test build can point the updater at a local mock; the real build always uses the fixed repository.
async function sources() {
    if (typeof __FCK_TEST__ !== 'undefined' && __FCK_TEST__) {
        const { selfupdate_base: base } = await chrome.storage.local.get('selfupdate_base')
        if (typeof base === 'string' && base) {
            return {
                raw: path => `${base}/${path}`,
                zip: `${base}/archive.zip`,
                releaseApi: `${base}/releases-latest.json`,
                releaseZip: `${base}/${ZIP_FILE}`,
                packageZip: `${base}/${ZIP_FILE}`,
                legacyZip: `${base}/${LEGACY_ZIP_FILE}`,
            }
        }
    }
    return {
        raw: path => rawUrl(path),
        zip: archiveUrl(),
        releaseApi: latestReleaseApiUrl(),
        releaseZip: latestReleaseZipUrl(),
        packageZip: packageZipUrl(),
        legacyZip: rawUrl(LEGACY_ZIP_FILE),
    }
}

async function fetchConditional(url, { limit, etag = '', headers: extraHeaders = {} }) {
    const headers = { ...extraHeaders, ...(etag ? { 'If-None-Match': etag } : {}) }
    const response = await fetch(url, { headers, cache: 'no-store', credentials: 'omit', redirect: 'follow' })
    if (response.status === 200 && Number(response.headers.get('content-length')) > limit) throw new Error('Ответ слишком большой')
    return { status: response.status, etag: response.headers.get('etag') || '', response }
}

async function fetchChecked(url, { limit }) {
    const response = await fetch(url, { cache: 'no-store', credentials: 'omit', redirect: 'follow' })
    if (!response.ok) throw new Error(`GitHub ответил ${response.status}`)
    if (Number(response.headers.get('content-length')) > limit) throw new Error('Ответ слишком большой')
    return response
}

/** Address of a file of the update repository (the mock server in test builds). */
export const repoFileUrl = async path => (await sources()).raw(path)

export const getMeta = async () => (await chrome.storage.local.get('selfupdate_meta')).selfupdate_meta || {}
const setMeta = async patch => chrome.storage.local.set({ selfupdate_meta: { ...(await getMeta()), ...patch } })

async function showBadge(on) {
    try {
        await chrome.action.setBadgeText({ text: on ? '↑' : '' })
        if (on) await chrome.action.setBadgeBackgroundColor({ color: '#5557ee' })
    } catch {
        /* no action API: nothing to show */
    }
}

/** The package for `latest`, downloaded once and kept until it is installed. */
async function stage(latest, current) {
    const staged = await getStaged()
    if (staged && compareVersions(staged.version, current.version) > 0 && compareVersions(staged.version, latest) >= 0) return staged
    const src = await sources()
    const response = await fetchChecked(src.zip, { limit: 20 * 1024 * 1024 })
    const pkg = pickPackage(await readZip(await response.arrayBuffer()), current)
    await putStaged(pkg)
    return pkg
}

/**
 * Installs the staged package into the allowed folder. `ask` is true only when the caller is inside a user gesture (a click).
 * @returns {Promise<{ok:true, version:string}|{ok:false, need?:'folder'|'permission', error?:string}>}
 */
export async function applyStaged({ ask = false, folder } = {}) {
    const current = chrome.runtime.getManifest()
    const staged = await getStaged()
    if (!staged) return { ok: false, error: 'Обновление ещё не скачано' }
    if (compareVersions(staged.version, current.version) <= 0) {
        await clearStaged()
        return { ok: false, error: 'Уже установлена эта версия' }
    }
    const handle = folder || (await getFolder())
    if (!handle) return { ok: false, need: 'folder' }
    const opts = { mode: 'readwrite' }
    if ((await handle.queryPermission(opts)) !== 'granted') {
        if (!ask || (await handle.requestPermission(opts)) !== 'granted') return { ok: false, need: 'permission' }
    }
    const check = await checkFolder(handle, current)
    if (!check.ok) return { ok: false, need: 'folder', error: check.reason }
    try {
        await installFiles(handle, staged.files)
    } catch (error) {
        return { ok: false, error: `Не удалось записать файлы: ${String((error && error.message) || error)}` }
    }
    await clearStaged()
    await setMeta({ installedVersion: staged.version, available: false, error: '' })
    await showBadge(false)
    return { ok: true, version: staged.version }
}

/** Reload the extension so that the new files take effect (not in tests: the page under test would be killed). */
export function reloadSoon() {
    if (typeof __FCK_TEST__ !== 'undefined' && __FCK_TEST__) return
    setTimeout(() => chrome.runtime.reload(), 300)
}

async function handleNotModified(prev, current, auto) {
    const latest = typeof prev.latest === 'string' && prev.latest ? prev.latest : current.version
    if (compareVersions(latest, current.version) <= 0) {
        await clearStaged()
        await setMeta({ checkedAt: Date.now(), latest, available: false, staged: false, notes: [], error: '' })
        await showBadge(false)
        return { ok: true, available: false, latest }
    }
    const staged = await getStaged()
    if (staged && compareVersions(staged.version, current.version) > 0) {
        await setMeta({ checkedAt: Date.now(), latest: staged.version, available: true, staged: true, error: '' })
        await showBadge(true)
        if (auto) {
            const done = await applyStaged({ ask: false })
            if (done.ok) return { ok: true, installed: done.version }
        }
        return { ok: true, available: true, latest: staged.version, staged: true }
    }
    return null
}

async function installZipResult(buffer, { current, auto, src, releaseBody = null, metaExtra = {} }) {
    const entries = await readZip(buffer)
    const pkg = pickPackage(entries, current, { allowOlder: true })
    if (compareVersions(pkg.version, current.version) <= 0) {
        await clearStaged()
        await setMeta({ checkedAt: Date.now(), latest: pkg.version, available: false, staged: false, notes: [], error: '', ...metaExtra })
        await showBadge(false)
        return { ok: true, available: false, latest: pkg.version }
    }
    let notes = pkg.changelog ? parseChangelog(pkg.changelog.slice(0, MAX_TEXT), current.version, pkg.version) : []
    if (!notes.length && releaseBody?.text) {
        notes = parseReleaseBody(releaseBody.text, pkg.version, releaseBody.publishedAt)
    }
    if (!notes.length) {
        try {
            const log = await fetchChecked(src.raw('CHANGELOG.md'), { limit: MAX_TEXT })
            notes = parseChangelog((await log.text()).slice(0, MAX_TEXT), current.version, pkg.version)
        } catch {
            /* the list of changes is a courtesy */
        }
    }
    await putStaged({ version: pkg.version, files: pkg.files })
    await setMeta({ checkedAt: Date.now(), latest: pkg.version, available: true, staged: true, notes, error: '', ...metaExtra })
    await showBadge(true)
    if (auto) {
        const done = await applyStaged({ ask: false })
        if (done.ok) return { ok: true, installed: done.version }
    }
    return { ok: true, available: true, latest: pkg.version, staged: true }
}

async function tryZipSource(url, mode, { prev, current, auto, src }) {
    const useEtag = prev.sourceMode === mode && prev.zipEtag && !(prev.available && !prev.staged) ? prev.zipEtag : ''
    let zipRes = await fetchConditional(url, { limit: MAX_ZIP, etag: useEtag })
    if (zipRes.status === 304) {
        const cached = await handleNotModified(prev, current, auto)
        if (cached) return cached
        zipRes = await fetchConditional(url, { limit: MAX_ZIP })
    }
    if (zipRes.status === 200) {
        return installZipResult(await zipRes.response.arrayBuffer(), {
            current,
            auto,
            src,
            metaExtra: { sourceMode: mode, zipEtag: zipRes.etag },
        })
    }
    if (zipRes.status === 404) return null
    throw new Error(`GitHub ответил ${zipRes.status}`)
}

/** @param {{auto?:boolean}} opts auto: install by itself when the folder is already allowed */
export async function checkForUpdate({ auto = false } = {}) {
    const current = chrome.runtime.getManifest()
    try {
        const src = await sources()
        const prev = await getMeta()

        // 1. GitHub Releases latest API (supports F_ckCencorVK.zip, F_ckCencorVK-*.zip, extension.zip, or sole .zip asset)
        const apiHeaders = { Accept: 'application/vnd.github+json' }
        const useRelEtag = prev.sourceMode === 'release' && prev.releaseEtag && !(prev.available && !prev.staged) ? prev.releaseEtag : ''
        let relRes = await fetchConditional(src.releaseApi, { limit: MAX_TEXT, etag: useRelEtag, headers: apiHeaders })
        if (relRes.status === 304) {
            const cached = await handleNotModified(prev, current, auto)
            if (cached) return cached
            relRes = await fetchConditional(src.releaseApi, { limit: MAX_TEXT, headers: apiHeaders })
        }
        if (relRes.status === 200) {
            const release = JSON.parse((await relRes.response.text()).slice(0, MAX_TEXT))
            const asset = pickReleaseAsset(release)
            if (asset) {
                const tagVer = releaseVersion(release)
                if (tagVer && compareVersions(tagVer, current.version) <= 0) {
                    await clearStaged()
                    await setMeta({ checkedAt: Date.now(), latest: tagVer, available: false, staged: false, notes: [], error: '', sourceMode: 'release', releaseEtag: relRes.etag })
                    await showBadge(false)
                    return { ok: true, available: false, latest: tagVer }
                }
                const dl = await fetchChecked(asset.url, { limit: MAX_ZIP })
                return installZipResult(await dl.arrayBuffer(), {
                    current,
                    auto,
                    src,
                    releaseBody: { text: release.body, publishedAt: release.published_at },
                    metaExtra: { sourceMode: 'release', releaseEtag: relRes.etag },
                })
            }
        } else if (relRes.status === 403 || relRes.status === 429) {
            // 2. GitHub API rate-limited -> direct latest release asset URL
            const direct = await tryZipSource(src.releaseZip, 'release-zip', { prev, current, auto, src })
            if (direct) return direct
        } else if (relRes.status !== 404) {
            throw new Error(`GitHub ответил ${relRes.status}`)
        }

        // 3. Repo-root ZIP fallback (F_ckCencorVK.zip, then legacy extension.zip)
        const rootZip = await tryZipSource(src.packageZip, 'zip', { prev, current, auto, src })
        if (rootZip) return rootZip
        const legacyZip = await tryZipSource(src.legacyZip, 'legacy-zip', { prev, current, auto, src })
        if (legacyZip) return legacyZip

        // 4. Classic fallback: extension/manifest.json + repository archive
        const response = await fetchChecked(src.raw('extension/manifest.json'), { limit: MAX_TEXT })
        const remote = JSON.parse((await response.text()).slice(0, MAX_TEXT))
        const latest = typeof remote.version === 'string' ? remote.version : ''
        if (!latest) throw new Error('В репозитории нет версии расширения')
        if (compareVersions(latest, current.version) <= 0) {
            await clearStaged()
            await setMeta({ checkedAt: Date.now(), latest, available: false, notes: [], error: '', sourceMode: 'manifest' })
            await showBadge(false)
            return { ok: true, available: false, latest }
        }
        let notes = []
        try {
            const log = await fetchChecked(src.raw('CHANGELOG.md'), { limit: MAX_TEXT })
            notes = parseChangelog((await log.text()).slice(0, MAX_TEXT), current.version, latest)
        } catch {
            /* the list of changes is a courtesy */
        }
        await setMeta({ checkedAt: Date.now(), latest, available: true, notes, error: '', staged: false, sourceMode: 'manifest' })
        await showBadge(true)
        const pkg = await stage(latest, current)
        await setMeta({ staged: true, latest: pkg.version })
        if (auto) {
            const done = await applyStaged({ ask: false })
            if (done.ok) return { ok: true, installed: done.version }
        }
        return { ok: true, available: true, latest: pkg.version, staged: true }
    } catch (error) {
        const message = String((error && error.message) || error)
        await setMeta({ checkedAt: Date.now(), error: message })
        return { ok: false, error: message }
    }
}
