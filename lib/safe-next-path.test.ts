import assert from 'node:assert/strict'
import test from 'node:test'
import { safeNextPath } from './safe-next-path.ts'

test('keeps paths of this site', () => {
  for (const path of ['/dashboard', '/admin/users/1?tab=a#top', '/api-keys']) assert.equal(safeNextPath(path, '/x'), path)
})

test('falls back for anything a browser would open elsewhere', () => {
  for (const next of [null, undefined, '', 'dashboard', 'https://evil.example', '//evil.example', '/\\evil.example', '/\t/evil.example', '/\n\\evil.example', '/.//evil.example', 'javascript:alert(1)']) {
    assert.equal(safeNextPath(next, '/x'), '/x', String(next))
  }
})
