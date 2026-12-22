import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let db: typeof import('../../lib/db/index.ts').db
let keys: typeof import('../../lib/api-keys.ts')
let suspension: typeof import('../../lib/user-suspension.ts')
let gateway: typeof import('../../app/api/gateway/[service]/[api]/route.ts').GET
let readProjectEntitlements: typeof import('../../lib/project-entitlements.ts').readProjectEntitlements
const reason = '滥用接口'

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  process.env.DATABASE_URL = database.url
  process.env.SERVICE_CREDENTIALS_KEY = 'integration-test-credentials-key-0123456789'
  process.env.PROFILEHUB_ISSUER_URL = 'https://id.example/'
  ;({ db } = await import('../../lib/db/index.ts'))
  keys = await import('../../lib/api-keys.ts')
  suspension = await import('../../lib/user-suspension.ts')
  ;({ GET: gateway } = await import('../../app/api/gateway/[service]/[api]/route.ts'))
  ;({ readProjectEntitlements } = await import('../../lib/project-entitlements.ts'))
  await database.client.query(`INSERT INTO "subscription_plans" ("id", "name", "isDefault") VALUES ('free', 'Free', true)`)
})
after(() => database?.drop())

async function createUser() {
  const id = randomUUID()
  await database.client.query('INSERT INTO "user" ("id", "name", "email") VALUES ($1, $1, $1)', [id])
  return id
}

async function callGateway(token: string) {
  const response = await gateway(new Request('https://hub.example/api/gateway/none/none', { headers: { authorization: `Bearer ${token}` } }), { params: Promise.resolve({ service: 'none', api: 'none' }) })
  return { status: response.status, error: (await response.json()).error }
}

test('a suspended user cannot call the gateway, also with a new key, until resumed', async () => {
  const [actorId, userId, other] = [await createUser(), await createUser(), await createUser()]
  const token = await keys.getDefaultApiKeyToken(userId)
  const otherToken = await keys.getDefaultApiKeyToken(other)
  assert.deepEqual(await callGateway(token), { status: 404, error: 'api_not_found' })

  assert.ok((await suspension.setUserSuspended({ actorId, userId, suspended: true, reason }))?.suspendedAt)
  const refused = { status: 403, error: 'user_suspended' }
  assert.deepEqual(await callGateway(token), refused)
  assert.deepEqual(await callGateway((await keys.rotateDefaultApiKey(userId)).token), refused)
  const custom = await keys.createApiKey(userId, { name: 'new', expiresAt: null })
  assert.deepEqual(await callGateway(custom.token), refused)
  assert.deepEqual(await callGateway(token), { status: 401, error: 'unauthorized' }, 'a revoked key does not reveal the suspension')
  await assert.rejects(suspension.assertNotSuspended(db, userId), suspension.UserSuspendedError)
  assert.equal((await callGateway(otherToken)).status, 404)

  await suspension.setUserSuspended({ actorId, userId, suspended: true, reason })
  assert.deepEqual(await suspension.setUserSuspended({ actorId, userId, suspended: false, reason }), { suspendedAt: null })
  assert.equal((await callGateway(custom.token)).status, 404)
  await suspension.assertNotSuspended(db, userId)
  const { rows } = await database.client.query('SELECT "action", "actorId", "detail" FROM "activity_logs" WHERE "resourceId" = $1 ORDER BY "createdAt"', [userId])
  assert.deepEqual(rows, [{ action: 'user.suspended', actorId, detail: reason }, { action: 'user.resumed', actorId, detail: reason }], 'repeating a change is not logged')
  assert.equal(await suspension.setUserSuspended({ actorId, userId: 'missing', suspended: true, reason }), null)
})

test('a project sees the suspension without plans or permissions', async () => {
  const [actorId, userId] = [await createUser(), await createUser()]
  await database.client.query(`INSERT INTO "account" ("id", "accountId", "providerId", "userId") VALUES ($1, $1, 'profilehub', $1)`, [userId])
  await database.client.query(`INSERT INTO "projects" ("id", "code", "name") VALUES ($1, $2, 'Shop')`, [userId, `p-${userId.slice(0, 8)}`])
  const read = async () => {
    const result = await readProjectEntitlements(userId, userId)
    return { linked: result?.linked, suspended: result?.suspended, plans: result?.plans.length }
  }
  assert.deepEqual(await read(), { linked: true, suspended: false, plans: 1 })
  await suspension.setUserSuspended({ actorId, userId, suspended: true, reason })
  assert.deepEqual(await read(), { linked: true, suspended: true, plans: 0 })
})

test('the input needs an explicit state and a reason', () => {
  assert.equal(suspension.parseSuspensionInput({ suspended: 'true', reason }).ok, false)
  assert.equal(suspension.parseSuspensionInput({ suspended: true, reason: '短' }).ok, false)
  assert.deepEqual(suspension.parseSuspensionInput({ suspended: true, reason: ` ${reason} ` }), { ok: true, value: { suspended: true, reason } })
})
