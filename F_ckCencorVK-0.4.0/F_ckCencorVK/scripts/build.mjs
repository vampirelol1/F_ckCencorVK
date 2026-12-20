// Bundles the extension into dist/ (load that folder via chrome://extensions -> "Load unpacked").
// Usage: node scripts/build.mjs [--out dist] [--test --extra-match "https://127.0.0.1/*"]
// --test / --extra-match are used only by the e2e test (local mock server, editor reachable by Playwright).

import { build } from 'esbuild'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = name => {
    const i = args.indexOf(name)
    return i === -1 ? null : args[i + 1]
}
const out = resolve(root, opt('--out') || 'dist')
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
