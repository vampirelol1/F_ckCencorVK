// Minimal ZIP reader (stored + deflate) for the self-update: the package comes from GitHub as an ordinary .zip.
// Pure (no chrome.*), uses the standard DecompressionStream, so it runs in the service worker, in a page and in Node.

export const ZIP_LIMITS = Object.freeze({ files: 2000, fileBytes: 8 * 1024 * 1024, totalBytes: 24 * 1024 * 1024 })

const u16 = (v, o) => v.getUint16(o, true)
const u32 = (v, o) => v.getUint32(o, true)

async function inflateRaw(bytes, limit) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
    const reader = stream.getReader()
    const chunks = []
    let size = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.length
        if (size > limit) {
            await reader.cancel()
            throw new Error('Файл в архиве слишком большой')
        }
        chunks.push(value)
    }
    const out = new Uint8Array(size)
    let at = 0
    for (const c of chunks) {
        out.set(c, at)
        at += c.length
    }
    return out
}

/** A path inside the archive is safe when it is relative and has no "..", no backslashes and no drive letters. */
export function safePath(path) {
    return typeof path === 'string' && path.length > 0 && path.length < 300 && !path.startsWith('/') && !path.includes('\\') && !path.includes('\u0000') && !/(^|\/)\.\.?(\/|$)/.test(path) && !/^[A-Za-z]:/.test(path)
}

/**
 * @param {ArrayBuffer|Uint8Array} data
 * @returns {Promise<Map<string, Uint8Array>>} files by path (directories are left out)
 */
export async function readZip(data, limits = ZIP_LIMITS) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    // end of central directory: the last 22+ bytes
    let eocd = -1
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
        if (u32(view, i) === 0x06054b50) {
            eocd = i
            break
        }
    }
    if (eocd < 0) throw new Error('Это не zip-архив')
    const count = u16(view, eocd + 10)
    let at = u32(view, eocd + 16)
    if (count > limits.files) throw new Error('В архиве слишком много файлов')
    const files = new Map()
    let total = 0
    for (let n = 0; n < count; n++) {
        if (at + 46 > bytes.length || u32(view, at) !== 0x02014b50) throw new Error('Архив повреждён')
        const flags = u16(view, at + 8)
        const method = u16(view, at + 10)
        const compressed = u32(view, at + 20)
        const size = u32(view, at + 24)
        const nameLen = u16(view, at + 28)
        const extraLen = u16(view, at + 30)
        const commentLen = u16(view, at + 32)
        const local = u32(view, at + 42)
        const rawName = new TextDecoder('utf-8').decode(bytes.subarray(at + 46, at + 46 + nameLen))
        at += 46 + nameLen + extraLen + commentLen
        if (rawName.startsWith('\\\\') || /^[A-Za-z]:/.test(rawName)) throw new Error(`Недопустимый путь в архиве: ${rawName.slice(0, 60)}`)
        const name = rawName.replace(/\\/g, '/')
        if (name.endsWith('/')) continue
        if (!safePath(name)) throw new Error(`Недопустимый путь в архиве: ${name.slice(0, 60)}`)
        if (flags & 1) throw new Error('Архив зашифрован')
        if (size > limits.fileBytes) throw new Error('Файл в архиве слишком большой')
        total += size
        if (total > limits.totalBytes) throw new Error('Архив слишком большой')
        if (local + 30 > bytes.length || u32(view, local) !== 0x04034b50) throw new Error('Архив повреждён')
        const start = local + 30 + u16(view, local + 26) + u16(view, local + 28)
        const raw = bytes.subarray(start, start + compressed)
        if (raw.length !== compressed) throw new Error('Архив обрезан')
        let content
        if (method === 0) content = raw.slice()
        else if (method === 8) content = await inflateRaw(raw, limits.fileBytes)
        else throw new Error(`Неподдерживаемый способ сжатия (${method})`)
        if (content.length !== size) throw new Error(`Размер файла не сходится: ${name.slice(0, 60)}`)
        files.set(name, content)
    }
    return files
}
