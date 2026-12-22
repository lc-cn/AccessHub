import assert from 'node:assert/strict'
import test from 'node:test'
import { hasPermission, parsePermissionInput } from './permissions.ts'

test('normalizes permission definitions and assigned plans', () => {
  assert.deepEqual(parsePermissionInput({ code: 'Service.QSign.Invoke', name: '调用 QQSign', planIds: ['pro', 'pro', '', 'plus'] }), {
    ok: true,
    value: { code: 'service.qsign.invoke', name: '调用 QQSign', description: '', planIds: ['pro', 'plus'] },
  })
  assert.equal(parsePermissionInput({ code: '1bad', name: 'Bad' }).ok, false)
})

test('allows public requirements and explicit grants while administrators bypass grants', () => {
  const userPermissions = { all: false, grants: new Map<string, Set<string | null>>([['permission-a', new Set([null])], ['permission-p', new Set(['project-a'])]]) }
  assert.equal(hasPermission(userPermissions, null, null), true)
  assert.equal(hasPermission(userPermissions, 'permission-a', 'project-b'), true)
  assert.equal(hasPermission(userPermissions, 'permission-b', null), false)
  assert.deepEqual(['project-a', 'project-b', null].map((projectId) => hasPermission(userPermissions, 'permission-p', projectId)), [true, false, false], 'a project plan grants nothing elsewhere')
  assert.equal(hasPermission({ all: true, grants: new Map() }, 'permission-b', null), true)
})
