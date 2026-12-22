// Prepares the folder for GitHub: the whole project plus the READY extension in `extension/` (what the self-update downloads).
// Usage: node scripts/make-repo.mjs [out-dir]   (default: repo-out)

import { cp, mkdir, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = resolve(process.argv[2] || join(root, 'repo-out'))

await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })
const build = spawnSync('node', [join(root, 'scripts/build.mjs'), '--out', join(out, 'extension')], { encoding: 'utf8' })
if (build.status !== 0) {
    console.error(build.stdout, build.stderr)
    process.exit(1)
}
for (const name of ['src', 'scripts', 'icons', 'list', 'manifest.json', 'package.json', 'package-lock.json', 'README.md', 'CHANGELOG.md', '.gitignore']) {
    await cp(join(root, name), join(out, name), { recursive: true })
}
console.log(`repository folder: ${out}`)
