import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let reserveApiUsage: typeof import('../../lib/gateway-allowance.ts').reserveApiUsage

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  // lib/db opens its pool lazily from DATABASE_URL, on the first query.
  process.env.DATABASE_URL = database.url
  ;({ reserveApiUsage } = await import('../../lib/gateway-allowance.ts'))
  await database.client.query(`INSERT INTO "subscription_plans" ("id", "name", "rank", "isDefault", "rateLimit", "dailyLimit")
    VALUES ('free', 'Free', 0, true, -1, 5), ('pro', 'Pro', 100, false, -1, 2)`)
})
after(() => database?.drop())

async function createUser({ plan, credits }: { plan?: string; credits?: number } = {}) {
  const userId = randomUUID()
  await database.client.query('INSERT INTO "user" ("id", "name", "email") VALUES ($1, $1, $1)', [userId])
  if (plan) {
    await database.client.query(`INSERT INTO "plan_entitlements" ("id", "userId", "planId", "startsAt") VALUES ($1, $1, $2, '2020-01-01')`, [userId, plan])
  }
  if (credits) {
    await database.client.query('INSERT INTO "credit_grants" ("id", "userId", "credits", "remainingCredits") VALUES ($1, $1, $2, $2)', [userId, credits])
  }
  return userId
}

async function usageByPlan(userId: string) {
  const { rows } = await database.client.query<{ planId: string; total: number; rows: number }>(
    'SELECT "planId", sum("requestCount")::int AS total, count(*)::int AS rows FROM "api_usage" WHERE "userId" = $1 GROUP BY 1', [userId])
  return Object.fromEntries(rows.map((row) => [row.planId, { total: row.total, rows: row.rows }]))
}

test('concurrent commits never exceed the daily limit', async () => {
  const userId = await createUser()
  const results = await Promise.all(Array.from({ length: 20 }, () => reserveApiUsage(userId)))
  assert.equal(results.filter((result) => result.ok).length, 5)
  assert.ok(results.filter((result) => !result.ok).every((result) => result.status === 429 && result.body.period === 'day'))
  assert.deepEqual(await usageByPlan(userId), { free: { total: 5, rows: 1 } })
})

test('concurrent commits never overspend credits', async () => {
  const userId = await createUser({ credits: 5 })
  // Three units exceed what is left of the plan after one request, so credits pay for one of the rest.
  const results = await Promise.all(Array.from({ length: 6 }, () => reserveApiUsage(userId, 3)))
  assert.deepEqual(results.map((result) => result.ok ? result.allowanceSource : result.status).sort(), [429, 429, 429, 429, 'credits', 'default_plan'])
  const { rows: [grant] } = await database.client.query('SELECT "remainingCredits" FROM "credit_grants" WHERE "userId" = $1', [userId])
  assert.equal(grant.remainingCredits, 2)
})

test('falls back from the current plan to the default plan and then to credits', async () => {
  const userId = await createUser({ plan: 'pro', credits: 1 })
  const sources: Array<string | number> = []
  for (let request = 0; request < 9; request += 1) {
    const result = await reserveApiUsage(userId, 1, 'request-reference')
    sources.push(result.ok ? result.allowanceSource : result.status)
  }
  assert.deepEqual(sources, [
    ...Array(2).fill('current_plan'), ...Array(5).fill('default_fallback'), 'credits', 429,
  ])
  assert.deepEqual(await usageByPlan(userId), { pro: { total: 2, rows: 1 }, free: { total: 5, rows: 1 } })
  const { rows } = await database.client.query('SELECT "delta", "balanceAfter", "reason", "referenceId" FROM "credit_transactions" WHERE "userId" = $1', [userId])
  assert.deepEqual(rows, [{ delta: -1, balanceAfter: 0, reason: 'api_usage', referenceId: 'request-reference' }])
})

test('a preflight check records nothing', async () => {
  const userId = await createUser({ plan: 'pro' })
  const result = await reserveApiUsage(userId, 1, undefined, { commit: false })
  assert.equal(result.ok && result.allowanceSource, 'current_plan')
  assert.deepEqual(await usageByPlan(userId), {})
})
