import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { findStaticFile } from './static.ts'

test('serves real modules and document routes without treating missing assets as HTML', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'abstract-static-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'assets/release'), { recursive: true })
  writeFileSync(join(root, 'index.html'), '<div id="root"></div>')
  writeFileSync(join(root, 'assets/release/main.js'), 'export const ready = true')
  assert.equal(findStaticFile(root, '/assets/release/main.js'), join(root, 'assets/release/main.js'))
  assert.equal(findStaticFile(root, '/'), join(root, 'index.html'))
  assert.equal(findStaticFile(root, '/settings'), join(root, 'index.html'))
  for (const path of ['/1e1fe3b7f3dfa57e.js', '/assets/missing.mjs', '/assets/missing', '/assets/release/main.js/child', '/missing.css', '/missing.wasm', '/api/missing', '/%2e%2e/secret', '/%00', '/%zz']) {
    assert.equal(findStaticFile(root, path), null, path)
  }
})
