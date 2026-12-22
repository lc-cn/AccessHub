import assert from 'node:assert/strict'
import test from 'node:test'
import { deliveryAdvice, projectSetup } from './project-setup.ts'

const bare = { tokenPrefix: null, webhookUrl: null, siteUrl: null }
const event = (deliveryStatus: string, lastError: string | null = null) => ({ type: 'purchase.completed', deliveryStatus, lastError })

test('leads through the required steps in order', () => {
  assert.equal(projectSetup(bare, 0, []).next, 'credentials')
  assert.equal(projectSetup({ ...bare, tokenPrefix: 'ahp_' }, 0, []).next, 'product')
  assert.equal(projectSetup({ ...bare, tokenPrefix: 'ahp_' }, 1, []).next, 'redeem')
})

test('a project that pulls is complete after its first purchase', () => {
  const setup = projectSetup({ ...bare, tokenPrefix: 'ahp_' }, 1, [event('pull_only')])
  assert.equal(setup.complete, true)
  assert.equal(setup.steps.some((step) => step.key === 'delivery'), false)
})

test('a notified project is complete once it has confirmed a purchase', () => {
  const project = { ...bare, tokenPrefix: 'ahp_', webhookUrl: 'https://app.example/hook' }
  const waiting = projectSetup(project, 1, [event('pending', '项目返回 HTTP 401')])
  assert.deepEqual([waiting.next, waiting.lastError], ['delivery', '项目返回 HTTP 401'])
  assert.equal(projectSetup(project, 1, [event('delivered')]).complete, true)
})

test('explains what to check for each kind of delivery error', () => {
  assert.match(deliveryAdvice('项目返回 HTTP 401'), /签名密钥/)
  assert.match(deliveryAdvice('项目返回 HTTP 404'), /通知地址/)
  assert.match(deliveryAdvice('项目返回 HTTP 308'), /跳转/)
  assert.match(deliveryAdvice('项目返回 HTTP 422'), /商品标识/)
  assert.match(deliveryAdvice('项目返回 HTTP 502'), /项目日志/)
  assert.match(deliveryAdvice('fetch failed（ENOTFOUND）'), /没有连上/)
})
