import assert from 'node:assert/strict'
import test from 'node:test'
import { boostLimit, orderPlanCandidates, planCovers, type PlanPolicy } from './plan-scopes.ts'

const plan = (planId: string, projectId: string | null, rank = 0): PlanPolicy => ({ planId, planName: planId, projectId, rank, isDefault: false, rateLimit: -1, dailyLimit: -1, weeklyLimit: -1, monthlyLimit: -1, bonusPercent: 0, expiresAt: null })
const ids = (plans: PlanPolicy[]) => plans.map((item) => item.planId)

test('uses held plans before defaults, and project plans before shared ones', () => {
  const held = [plan('shared-pro', null, 200), plan('shared-go', null, 100), plan('a-pro', 'a', 10), plan('b-pro', 'b', 900)]
  const defaults = [plan('shared-free', null), plan('a-free', 'a'), plan('b-free', 'b')]
  assert.deepEqual(ids(orderPlanCandidates(held, defaults, 'a')), ['a-pro', 'shared-pro', 'a-free', 'shared-free'])
  assert.deepEqual(ids(orderPlanCandidates(held, defaults, 'c')), ['shared-pro', 'shared-free'])
  assert.deepEqual(ids(orderPlanCandidates(held, defaults, null)), ['shared-pro', 'shared-free'])
  assert.deepEqual(orderPlanCandidates([], [], 'a'), [])
})

test('a default plan that was also granted is used once, as the default', () => {
  assert.deepEqual(ids(orderPlanCandidates([plan('free', null)], [plan('free', null)], null)), ['free'])
})

test('a bonus rounds down and leaves unlimited quotas alone', () => {
  assert.deepEqual([boostLimit(100, 25), boostLimit(3, 50), boostLimit(-1, 50), boostLimit(100, 0)], [125, 4, -1, 100])
})

test('project plans cover only their own project', () => {
  assert.deepEqual([planCovers(null, 'a'), planCovers(null, null), planCovers('a', 'a'), planCovers('a', 'b'), planCovers('a', null)], [true, true, true, false, false])
})
