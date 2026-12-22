// Bundles the extension into dist/ (load that folder via chrome://extensions -> "Load unpacked").
// Usage: node scripts/build.mjs [--out dist] [--test --extra-match "https://127.0.0.1/*"]
// --test / --extra-match are used only by the e2e test (local mock server, editor reachable by Playwright).

import { build } from 'esbuild'
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = name => {
    const i = args.indexOf(name)
    return i === -1 ? null : args[i + 1]
}
const out = resolve(root, opt('--out') || 'dist')
const zipOut = opt('--zip') ? resolve(root, opt('--zip')) : null
const extraMatch = opt('--extra-match')
const testBuild = args.includes('--test')

await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })

const entries = {
    background: 'src/background/index.js',
    content: 'src/content/index.js',
    inject: 'src/inject/index.js',
    popup: 'src/popup/popup.js',
    update: 'src/update/update.js',
}
await build({
    entryPoints: Object.fromEntries(Object.entries(entries).map(([name, file]) => [name, join(root, file)])),
    outdir: out,
    bundle: true,
    format: 'iife',
    target: 'chrome111',
    legalComments: 'none',
    define: { __FCK_TEST__: String(testBuild) },
    logLevel: 'warning',
})

await cp(join(root, 'src/popup/popup.html'), join(out, 'popup.html'))
await cp(join(root, 'src/popup/popup.css'), join(out, 'popup.css'))
await cp(join(root, 'src/update/update.html'), join(out, 'update.html'))
await cp(join(root, 'icons'), join(out, 'icons'), { recursive: true })

const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'))
if (extraMatch) {
    for (const script of manifest.content_scripts) script.matches.push(extraMatch)
    manifest.host_permissions = [...(manifest.host_permissions || []), extraMatch] // lets the test harness find the tab by URL
}
await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')

console.log(`built ${out}`)

if (zipOut) {
    const crcTable = new Uint32Array(256)
    for (let i = 0; i < 256; i++) {
        let c = i
        for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
        crcTable[i] = c >>> 0
    }
    const crc32 = buf => {
        let c = 0xffffffff
        for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
        return (c ^ 0xffffffff) >>> 0
    }
    const collect = async (dir, prefix = '') => {
        const list = []
        for (const ent of await readdir(dir, { withFileTypes: true })) {
            const full = join(dir, ent.name)
            const rel = prefix ? `${prefix}/${ent.name}` : ent.name
            if (ent.isDirectory()) list.push(...(await collect(full, rel)))
            else if (ent.isFile()) list.push({ path: rel, bytes: await readFile(full) })
        }
        return list
    }
    const entries = await collect(out)
    try {
        entries.push({ path: 'CHANGELOG.md', bytes: await readFile(join(root, 'CHANGELOG.md')) })
    } catch {
        /* optional */
    }
    entries.sort((a, b) => a.path.localeCompare(b.path))
    const locals = []
    const centrals = []
    let offset = 0
    for (const { path, bytes } of entries) {
        const nameBuf = Buffer.from(path, 'utf8')
        const crc = crc32(bytes)
        const deflated = deflateRawSync(bytes, { level: 9 })
        const useDeflate = deflated.length < bytes.length
        const body = useDeflate ? deflated : bytes
        const method = useDeflate ? 8 : 0

        const local = Buffer.alloc(30 + nameBuf.length)
        local.writeUInt32LE(0x04034b50, 0)
        local.writeUInt16LE(20, 4)
        local.writeUInt16LE(0x0800, 6) // UTF-8
        local.writeUInt16LE(method, 8)
        local.writeUInt16LE(0, 10)
        local.writeUInt16LE(0, 12)
        local.writeUInt32LE(crc, 14)
        local.writeUInt32LE(body.length, 18)
        local.writeUInt32LE(bytes.length, 22)
        local.writeUInt16LE(nameBuf.length, 26)
        local.writeUInt16LE(0, 28)
        nameBuf.copy(local, 30)
        locals.push(local, body)

        const central = Buffer.alloc(46 + nameBuf.length)
        central.writeUInt32LE(0x02014b50, 0)
        central.writeUInt16LE(20, 4)
        central.writeUInt16LE(20, 6)
        central.writeUInt16LE(0x0800, 8) // UTF-8
        central.writeUInt16LE(method, 10)
        central.writeUInt16LE(0, 12)
        central.writeUInt16LE(0, 14)
        central.writeUInt32LE(crc, 16)
        central.writeUInt32LE(body.length, 20)
        central.writeUInt32LE(bytes.length, 24)
        central.writeUInt16LE(nameBuf.length, 28)
        central.writeUInt16LE(0, 30)
        central.writeUInt16LE(0, 32)
        central.writeUInt16LE(0, 34)
        central.writeUInt16LE(0, 36)
        central.writeUInt32LE(0, 38)
        central.writeUInt32LE(offset, 42)
        nameBuf.copy(central, 46)
        centrals.push(central)

        offset += local.length + body.length
    }
    const cdSize = centrals.reduce((s, b) => s + b.length, 0)
    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(0x06054b50, 0)
    eocd.writeUInt16LE(0, 4)
    eocd.writeUInt16LE(0, 6)
    eocd.writeUInt16LE(entries.length, 8)
    eocd.writeUInt16LE(entries.length, 10)
    eocd.writeUInt32LE(cdSize, 12)
    eocd.writeUInt32LE(offset, 16)
    eocd.writeUInt16LE(0, 20)
    const archive = Buffer.concat([...locals, ...centrals, eocd])
    await writeFile(zipOut, archive)
    console.log(`packed ${zipOut} (${archive.length} bytes)`)
}
