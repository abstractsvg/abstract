import { randomBytes } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

export function publishBuild(source, destination) {
  mkdirSync(destination, { recursive: true })
  const entries = readdirSync(source)
  // Publish dependencies first, retain previous releases, then replace the HTML entry points.
  for (const name of entries.filter((name) => !name.endsWith('.html'))) {
    cpSync(join(source, name), join(destination, name), { recursive: true })
  }
  for (const name of entries.filter((name) => name.endsWith('.html'))) {
    const next = join(destination, `.${name}.next`)
    cpSync(join(source, name), next)
    renameSync(next, join(destination, name))
  }
}

async function buildRelease() {
  const protect = process.argv.includes('--protect')
  if (process.argv.slice(2).some((arg) => arg !== '--protect')) throw new Error('Usage: node scripts/build.mjs [--protect]')
  const root = resolve(import.meta.dirname, '..')
  const stage = mkdtempSync(join(tmpdir(), 'abstract-build-'))
  try {
    const { build } = await import('vite')
    // Protection changes bytes after Vite hashing. A fresh namespace prevents mixed cached builds.
    const release = randomBytes(12).toString('hex')
    await build({ root, build: { outDir: stage, assetsDir: `assets/${release}`, emptyOutDir: false } })
    if (protect) {
      for (const args of [[], ['--check']]) {
        const result = spawnSync(join(root, 'node_modules/.bin/estrogen'), ['-c', join(root, 'estrogen.toml'), ...args, stage], { cwd: root, stdio: 'inherit' })
        if (result.error) throw result.error
        if (result.status !== 0) throw new Error(`Obfuscation ${args.length ? 'verification' : 'build'} failed (${result.status ?? result.signal})`)
      }
    }
    publishBuild(stage, join(root, 'dist'))
    console.log(`Published ${release}; previous asset URLs remain available.`)
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  buildRelease().catch((error) => { console.error(error); process.exitCode = 1 })
}
