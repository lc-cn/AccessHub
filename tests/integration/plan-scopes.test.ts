import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let db: typeof import('../../lib/db/index.ts').db
let reserveApiUsage: typeof import('../../lib/gateway-allowance.ts').reserveApiUsage
let refundApiUsage: typeof import('../../lib/gateway-allowance.ts').refundApiUsage
let permissions: typeof import('../../lib/permissions.ts')
let entitlements: typeof import('../../app/api/downstream/v1/entitlements/route.ts').GET
let credentials: { token: string }

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  process.env.DATABASE_URL = database.url
  process.env.SERVICE_CREDENTIALS_KEY = 'test-only-service-credential-key-32-bytes'
  process.env.PROFILEHUB_ISSUER_URL = 'https://id.example'
  ;({ db } = await import('../../lib/db/index.ts'))
  ;({ reserveApiUsage, refundApiUsage } = await import('../../lib/gateway-allowance.ts'))
  permissions = await import('../../lib/permissions.ts')
  ;({ GET: entitlements } = await import('../../app/api/downstream/v1/entitlements/route.ts'))
  await database.client.query(`INSERT INTO "user" ("id", "name", "email") VALUES ('admin', 'Admin', 'admin')`)
  await database.client.query(`INSERT INTO "projects" ("id", "code", "name") VALUES ('a', 'app-a', 'A'), ('b', 'app-b', 'B')`)
  await database.client.query(`INSERT INTO "subscription_plans" ("id", "projectId", "name", "rank", "isDefault", "rateLimit", "dailyLimit") VALUES
    ('free', NULL, 'Free', 0, true, -1, 1), ('pro', NULL, 'Pro', 100, false, -1, 2),
    ('a-free', 'a', 'Free', 0, true, -1, 1), ('a-pro', 'a', 'Pro', 100, false, -1, 2), ('b-pro', 'b', 'Pro', 100, false, -1, 2)`)
  await database.client.query(`INSERT INTO "plan_bonuses" ("id", "planId", "withPlanId", "percent") VALUES ('1', 'a-pro', 'pro', 50), ('2', 'a-pro', 'b-pro', 100)`)
  await database.client.query(`INSERT INTO "permissions" ("id", "code", "name") VALUES ('call', 'service.call', 'Call')`)
  await database.client.query(`INSERT INTO "plan_permission_grants" ("id", "planId", "permissionId") VALUES ('g', 'a-pro', 'call')`)
  const projects = await import('../../lib/projects.ts')
  credentials = (await projects.issueProjectCredentials('a', 'admin'))!
})
after(() => database?.drop())

async function createUser(plans: string[] = [], credits = 0) {
  const userId = randomUUID()
  await database.client.query('INSERT INTO "user" ("id", "name", "email") VALUES ($1, $1, $1)', [userId])
  for (const plan of plans) await database.client.query(`INSERT INTO "plan_entitlements" ("id", "userId", "planId", "startsAt") VALUES ($1, $2, $3, '2020-01-01')`, [randomUUID(), userId, plan])
  if (credits) await database.client.query('INSERT INTO "credit_grants" ("id", "userId", "credits", "remainingCredits") VALUES ($1, $1, $2, $2)', [userId, credits])
  return userId
}
/** The plans that pay for successive calls, until one is refused. */
async function drain(userId: string, projectId: string | null) {
  const used: string[] = []
  for (;;) {
    const result = await reserveApiUsage(userId, 1, undefined, { projectId })
    if (!result.ok) return [...used, String(result.status)]
    used.push(result.charge?.kind === 'plan' ? result.charge.planId : 'credits')
  }
}

test('uses the project plan, the shared plan, both defaults and then Credits', async () => {
  const userId = await createUser(['pro', 'a-pro'], 1)
  // The shared plan raises the project plan from 2 to 3 calls.
  assert.deepEqual(await drain(userId, 'a'), ['a-pro', 'a-pro', 'a-pro', 'pro', 'pro', 'a-free', 'free', 'credits', '429'])
})

test('a shared plan alone works in every project, from one allowance', async () => {
  const userId = await createUser(['pro'])
  assert.deepEqual(await drain(userId, 'b'), ['pro', 'pro', 'free', '429'])
  assert.deepEqual(await drain(userId, 'a'), ['a-free', '429'], 'the shared allowance is already used up')
})

test('a project plan alone does not pay for other projects or unassigned services', async () => {
  const userId = await createUser(['a-pro'])
  assert.deepEqual(await drain(userId, 'b'), ['free', '429'])
  assert.deepEqual(await drain(userId, null), ['429'])
  assert.deepEqual(await drain(userId, 'a'), ['a-pro', 'a-pro', 'a-free', '429'])
})

test('two projects draw on the same Credits without overspending', async () => {
  const userId = await createUser([], 3)
  await drain(userId, null)
  await database.client.query('UPDATE "credit_grants" SET "remainingCredits" = 3 WHERE "userId" = $1', [userId])
  await database.client.query(`INSERT INTO "api_usage" ("id", "userId", "planId", "usageDate", "requestCount", "windowCount", "windowStartedAt") SELECT $1 || 'x', $1, 'a-free', "usageDate", 1, 1, now() FROM "api_usage" WHERE "userId" = $1 LIMIT 1`, [userId])
  const results = await Promise.all(['a', 'b', 'a', 'b', 'a', 'b'].map((projectId) => reserveApiUsage(userId, 1, undefined, { projectId })))
  assert.equal(results.filter((result) => result.ok && result.creditUsed).length, 3)
  assert.equal(results.filter((result) => !result.ok).length, 3)
})

test('the highest bonus wins, does not add up, and lapses with either plan', async () => {
  const limitOf = async (userId: string) => {
    await database.client.query('DELETE FROM "api_usage" WHERE "userId" = $1', [userId])
    return (await drain(userId, 'a')).filter((plan) => plan === 'a-pro').length
  }
  const userId = await createUser(['pro', 'a-pro', 'b-pro'])
  assert.equal(await limitOf(userId), 4)
  await database.client.query(`UPDATE "plan_entitlements" SET "expiresAt" = '2021-01-01' WHERE "userId" = $1 AND "planId" = 'b-pro'`, [userId])
  assert.equal(await limitOf(userId), 3)
  await database.client.query(`UPDATE "plan_entitlements" SET "expiresAt" = '2021-01-01' WHERE "userId" = $1 AND "planId" = 'pro'`, [userId])
  assert.equal(await limitOf(userId), 2)
})

test('a refund returns the call to the plan that paid', async () => {
  const userId = await createUser(['a-pro'])
  const result = await reserveApiUsage(userId, 1, undefined, { projectId: 'a' })
  assert.ok(result.ok && result.charge)
  await refundApiUsage(userId, result.charge)
  assert.deepEqual(await drain(userId, 'a'), ['a-pro', 'a-pro', 'a-free', 'free', '429'])
})

test('a missing shared default does not block a held plan or Credits', async () => {
  await database.client.query(`UPDATE "subscription_plans" SET "isDefault" = false WHERE "id" = 'free'`)
  try {
    assert.deepEqual(await drain(await createUser(['pro']), null), ['pro', 'pro', '429'])
    assert.deepEqual(await drain(await createUser([], 1), null), ['credits', '403'])
  } finally {
    await database.client.query(`UPDATE "subscription_plans" SET "isDefault" = true WHERE "id" = 'free'`)
  }
})

test('a project plan grants permissions only in its own project', async () => {
  const set = await permissions.resolveUserPermissions(db, await createUser(['a-pro']))
  assert.deepEqual(['a', 'b', null].map((projectId) => permissions.hasPermission(set, 'call', projectId)), [true, false, false])
  const other = await permissions.resolveUserPermissions(db, await createUser(['pro']))
  assert.equal(permissions.hasPermission(other, 'call', 'a'), false)
})

test('names, tiers and defaults are unique within a scope only', async () => {
  const insert = (id: string, projectId: string | null, name: string, rank: number, isDefault: boolean) => database.client.query('INSERT INTO "subscription_plans" ("id", "projectId", "name", "rank", "isDefault") VALUES ($1, $2, $3, $4, $5)', [id, projectId, name, rank, isDefault])
  for (const values of [['x', 'a', 'Pro', 5, false], ['x', 'a', 'Other', 100, false], ['x', 'a', 'Other', 5, true], ['x', null, 'Pro', 5, false], ['x', null, 'Other', 5, true]] as Array<Parameters<typeof insert>>) await assert.rejects(insert(...values), /unique/)
  await insert('b-free', 'b', 'Free', 0, true)
  await database.client.query(`DELETE FROM "subscription_plans" WHERE "id" = 'b-free'`)
})

test('a project reads the entitlements of a ProfileHub user, without plans of other projects', async () => {
  const read = async (query: string, token = credentials.token) => {
    const response = await entitlements(new Request(`https://hub.example/api/downstream/v1/entitlements${query}`, { headers: { authorization: `Bearer ${token}` } }))
    return { status: response.status, body: await response.json() }
  }
  const userId = await createUser(['pro', 'a-pro', 'b-pro'])
  await database.client.query(`INSERT INTO "account" ("id", "accountId", "providerId", "userId") VALUES ('link', 'sub-1', 'profilehub', $1), ('other', 'sub-2', 'github', $1)`, [userId])
  const { body } = await read('?subject=sub-1')
  assert.deepEqual([body.application, body.issuer, body.subject, body.linked, body.permissions], ['app-a', 'https://id.example', 'sub-1', true, ['service.call']])
  assert.deepEqual(body.plans.map((plan: { id: string; scope: string; default: boolean; limits: { day: number; minute: null } }) => [plan.id, plan.scope, plan.default, plan.limits.day]), [['a-pro', 'project', false, 4], ['pro', 'shared', false, 2], ['a-free', 'project', true, 1], ['free', 'shared', true, 1]])
  assert.equal(body.plans[0].limits.minute, null)
  const unknown = (await read('?subject=sub-2')).body
  assert.deepEqual([unknown.linked, unknown.plans.map((plan: { id: string }) => plan.id), unknown.permissions], [false, ['a-free', 'free'], []])
  assert.equal((await read('')).status, 400)
  assert.equal((await read('?subject=sub-1', 'ahp_wrong')).status, 401)
})

test('no user, not even an administrator, reveals permissions of another project', async () => {
  await database.client.query(`INSERT INTO "permissions" ("id", "code", "name") VALUES ('b-only', 'b.secret', 'B'), ('shared', 'shared.use', 'S'), ('b-service', 'b.service', 'BS'), ('unused', 'unused.code', 'U')`)
  await database.client.query(`INSERT INTO "plan_permission_grants" ("id", "planId", "permissionId") VALUES ('g1', 'b-pro', 'b-only'), ('g2', 'pro', 'shared'), ('g3', 'pro', 'b-service')`)
  await database.client.query(`INSERT INTO "api_services" ("id", "projectId", "code", "name", "baseUrl", "requiredPermissionId") VALUES ('b-svc', 'b', 'b-svc', 'B', 'https://b.example', 'b-service')`)
  const member = await createUser(['pro', 'b-pro'])
  await database.client.query(`INSERT INTO "account" ("id", "accountId", "providerId", "userId") VALUES ('l-admin', 'sub-admin', 'profilehub', 'admin'), ('l-member', 'sub-member', 'profilehub', $1)`, [member])
  await database.client.query(`UPDATE "user" SET "role" = 'admin' WHERE "id" = 'admin'`)
  const read = async (subject: string) => (await (await entitlements(new Request(`https://hub.example/x?subject=${subject}`, { headers: { authorization: `Bearer ${credentials.token}` } }))).json()).permissions
  assert.deepEqual(await read('sub-admin'), ['service.call', 'shared.use'])
  assert.deepEqual(await read('sub-member'), ['shared.use'])
})
