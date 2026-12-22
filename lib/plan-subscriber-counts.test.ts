import assert from 'node:assert/strict'
import test from 'node:test'
import { countEffectivePlanSubscribers } from './plan-subscriber-counts.ts'

test('counts users without an explicit subscription in the default plan', () => {
  const counts = countEffectivePlanSubscribers({
    plans: [{ id: 'basic', projectId: null, isDefault: true }, { id: 'pro', projectId: null, isDefault: false }],
    totalUsers: 3,
    entitlements: [{ userId: 'u2', planId: 'pro' }],
  })

  assert.deepEqual(counts, new Map([['basic', 2], ['pro', 1]]))
})

test('counts only the selected effective subscription for each user', () => {
  const counts = countEffectivePlanSubscribers({
    plans: [{ id: 'basic', projectId: null, isDefault: true }, { id: 'plus', projectId: null, isDefault: false }],
    totalUsers: 2,
    entitlements: [{ userId: 'u1', planId: 'plus' }, { userId: 'u2', planId: 'basic' }],
  })

  assert.deepEqual(counts, new Map([['basic', 1], ['plus', 1]]))
})

test('counts each project separately from the shared plans', () => {
  const counts = countEffectivePlanSubscribers({
    plans: [{ id: 'basic', projectId: null, isDefault: true }, { id: 'pro', projectId: null, isDefault: false }, { id: 'a-free', projectId: 'a', isDefault: true }, { id: 'a-pro', projectId: 'a', isDefault: false }],
    totalUsers: 3,
    entitlements: [{ userId: 'u1', planId: 'pro' }, { userId: 'u1', planId: 'a-pro' }, { userId: 'u2', planId: 'a-pro' }],
  })

  assert.deepEqual(counts, new Map([['basic', 2], ['pro', 1], ['a-free', 1], ['a-pro', 2]]))
})
