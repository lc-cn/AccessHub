import assert from 'node:assert/strict'
import test from 'node:test'
import { groupPlansByScope, labelPlanNames, planAction, planLabel } from './plan-tier.ts'

const current = { planId: 'pro', rank: 200 }

test('the default plan is always included', () => {
  assert.equal(planAction({ id: 'basic', rank: 0, isDefault: true }, current), 'included')
})

test('classifies the current, lower and higher tiers', () => {
  assert.equal(planAction({ id: 'pro', rank: 200, isDefault: false }, current), 'current')
  assert.equal(planAction({ id: 'go', rank: 100, isDefault: false }, current), 'downgrade')
  assert.equal(planAction({ id: 'plus', rank: 300, isDefault: false }, current), 'upgrade')
})

test('all paid plans are upgrades from the default plan', () => {
  assert.equal(planAction({ id: 'go', rank: 100, isDefault: false }, { planId: 'basic', rank: 0 }), 'upgrade')
})

test('a plan is an upgrade while nothing is held in its scope', () => {
  assert.equal(planAction({ id: 'project-pro', rank: 0, isDefault: false }, null), 'upgrade')
})

test('names the project of a project plan only', () => {
  assert.equal(planLabel('Pro', null), 'Pro')
  assert.equal(planLabel('Pro', '绘图'), 'Pro（绘图）')
  const plans = [{ id: 'a', projectName: null }, { id: 'b', projectName: '绘图' }]
  assert.deepEqual(labelPlanNames([{ planId: 'a', planName: 'Pro' }, { planId: 'b', planName: 'Pro' }, { planId: null, planName: null }], plans).map((row) => row.planName), ['Pro', 'Pro（绘图）', null])
})

test('groups plans by scope with the shared plans first', () => {
  const plan = (id: string, projectId: string | null) => ({ id, projectId, projectName: projectId && `项目 ${projectId}` })
  const groups = groupPlansByScope([plan('x1', 'x'), plan('free', null), plan('y1', 'y'), plan('pro', null), plan('x2', 'x')])
  assert.deepEqual(groups.map((group) => [group.projectName, group.plans.map((item) => item.id)]), [[null, ['free', 'pro']], ['项目 x', ['x1', 'x2']], ['项目 y', ['y1']]])
  assert.deepEqual(groupPlansByScope([]), [])
})
