// Writes the update into the folder of the unpacked extension through the File System Access API
// (the user picks the folder once; a handle to it is kept). Works with any FileSystemDirectoryHandle, so it is testable with the
// origin-private file system.

import { safePath } from './zip.js'

async function dirFor(root, parts, create) {
    let dir = root
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create })
    return dir
}

async function readText(root, path) {
    const parts = path.split('/')
    const dir = await dirFor(root, parts.slice(0, -1), false)
    const file = await (await dir.getFileHandle(parts.at(-1))).getFile()
    return file.text()
}

/**
 * Is `handle` the folder of THIS extension (a manifest.json of the same name and version in it)?
 * @returns {Promise<{ok:true}|{ok:false, reason:string}>}
 */
export async function checkFolder(handle, current) {
    if (!handle || handle.kind !== 'directory') return { ok: false, reason: 'Это не папка' }
    let manifest
    try {
        manifest = JSON.parse(await readText(handle, 'manifest.json'))
    } catch {
        return { ok: false, reason: 'В выбранной папке нет manifest.json. Нужна папка, которую вы загружали в chrome://extensions (та, где лежат manifest.json и background.js).' }
    }
    if (manifest.name !== current.name) return { ok: false, reason: 'В этой папке лежит другое расширение.' }
    if (manifest.version !== current.version) return { ok: false, reason: `В этой папке версия ${manifest.version}, а установлена ${current.version}: это не та папка, из которой загружено расширение.` }
    return { ok: true }
}

/** Writes every file, manifest.json LAST (an interrupted update then still leaves the old manifest). */
export async function installFiles(handle, files) {
    const ordered = [...files].sort((a, b) => (a.path === 'manifest.json') - (b.path === 'manifest.json'))
    for (const { path, bytes } of ordered) {
        if (!safePath(path)) throw new Error(`Недопустимый путь: ${path.slice(0, 60)}`)
        const parts = path.split('/')
        const dir = await dirFor(handle, parts.slice(0, -1), true)
        const file = await dir.getFileHandle(parts.at(-1), { create: true })
        const writable = await file.createWritable()
        try {
            await writable.write(bytes)
        } finally {
            await writable.close()
        }
    }
    return ordered.length
}

export async function writePermission(handle, ask) {
    const opts = { mode: 'readwrite' }
    if ((await handle.queryPermission(opts)) === 'granted') return true
    return ask ? (await handle.requestPermission(opts)) === 'granted' : false
}
