import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { publishBuild } from './build.mjs'

test('publishing a protected release preserves modules needed by cached pages', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'abstract-publish-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const old = join(root, 'dist')
  const next = join(root, 'next')
  mkdirSync(join(old, 'assets/old'), { recursive: true })
  mkdirSync(join(next, 'assets/new'), { recursive: true })
  writeFileSync(join(old, 'assets/old/main.js'), 'import "../../old-runtime.js"')
  writeFileSync(join(old, 'old-runtime.js'), 'export const oldRuntime = true')
  writeFileSync(join(old, 'index.html'), '<script src="/assets/old/main.js"></script>')
  writeFileSync(join(next, 'assets/new/main.js'), 'import "../../new-runtime.js"')
  writeFileSync(join(next, 'new-runtime.js'), 'export const newRuntime = true')
  writeFileSync(join(next, 'index.html'), '<script src="/assets/new/main.js"></script>')
  publishBuild(next, old)
  assert.equal(readFileSync(join(old, 'old-runtime.js'), 'utf8'), 'export const oldRuntime = true')
  assert.equal(readFileSync(join(old, 'assets/old/main.js'), 'utf8'), 'import "../../old-runtime.js"')
  assert.equal(readFileSync(join(old, 'assets/new/main.js'), 'utf8'), 'import "../../new-runtime.js"')
  assert.equal(readFileSync(join(old, 'new-runtime.js'), 'utf8'), 'export const newRuntime = true')
  assert.match(readFileSync(join(old, 'index.html'), 'utf8'), /assets\/new\/main.js/)
})
