import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let keys: typeof import('../../lib/api-keys.ts')
let status: typeof import('../../lib/admin-user-status.ts')
let auth: typeof import('../../lib/auth.ts').auth
let readProjectEntitlements: typeof import('../../lib/project-entitlements.ts').readProjectEntitlements
const reason = '滥用接口'
const password = 'a-long-test-password'

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  Object.assign(process.env, {
    DATABASE_URL: database.url,
    SERVICE_CREDENTIALS_KEY: 'integration-test-credentials-key-0123456789',
    BETTER_AUTH_SECRET: 'integration-test-auth-secret-0123456789',
    BETTER_AUTH_URL: 'http://localhost:3000',
    PROFILEHUB_ISSUER_URL: 'http://127.0.0.1:1', PROFILEHUB_CLIENT_ID: 'x', PROFILEHUB_CLIENT_SECRET: 'x',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', SMTP_USER: 'x', SMTP_PASS: 'x', SMTP_FROM: 'x@example.com',
  })
  keys = await import('../../lib/api-keys.ts')
  status = await import('../../lib/admin-user-status.ts')
  ;({ auth } = await import('../../lib/auth.ts'))
  ;({ readProjectEntitlements } = await import('../../lib/project-entitlements.ts'))
})
after(() => database?.drop())

async function createUser(role = 'user') {
  const id = randomUUID()
  await database.client.query('INSERT INTO "user" ("id", "name", "email", "emailVerified", "role") VALUES ($1, $1, $2, true, $3)', [id, `${id}@example.com`, role])
  const { password: hasher } = await auth.$context
  await database.client.query(`INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password") VALUES ($1, $1, 'credential', $1, $2)`, [id, await hasher.hash(password)])
  return id
}

// Each call comes from its own address, so the sign-in rate limit does not apply.
let address = 0
const signIn = (id: string) => auth.handler(new Request('http://localhost:3000/api/auth/sign-in/email', {
  method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', 'cf-connecting-ip': `203.0.113.${address += 1}` }, body: JSON.stringify({ email: `${id}@example.com`, password }),
}))
const sessionCount = async (id: string) => (await database.client.query('SELECT 1 FROM "session" WHERE "userId" = $1', [id])).rowCount

test('a disabled user is signed out, cannot sign in or call the gateway, and can be restored', async () => {
  const [actorId, userId, other] = [await createUser('admin'), await createUser(), await createUser()]
  assert.equal((await signIn(userId)).status, 200)
  assert.equal((await signIn(other)).status, 200)
  const token = await keys.getDefaultApiKeyToken(userId)

  assert.ok((await status.setUserDisabled({ actorId, userId, disabled: true, reason }))?.disabledAt)
  assert.equal(await sessionCount(userId), 0)
  assert.equal(await sessionCount(other), 1)
  assert.equal(await keys.authenticateApiKey(token), null)
  const refused = await signIn(userId)
  assert.equal(refused.status, 403)
  assert.equal((await refused.json()).code, 'ACCOUNT_DISABLED')
  assert.equal(refused.headers.get('set-cookie')?.includes('session_token=') ?? false, false)
  assert.equal(await sessionCount(userId), 0)

  await status.setUserDisabled({ actorId, userId, disabled: true, reason })
  assert.deepEqual(await status.setUserDisabled({ actorId, userId, disabled: false, reason }), { disabledAt: null })
  assert.equal((await signIn(userId)).status, 200)
  assert.equal((await keys.authenticateApiKey(token))?.userId, userId)
  const { rows } = await database.client.query('SELECT "action", "actorId", "detail" FROM "activity_logs" WHERE "resourceId" = $1 ORDER BY "createdAt"', [userId])
  assert.deepEqual(rows, [{ action: 'user.disabled', actorId, detail: reason }, { action: 'user.enabled', actorId, detail: reason }], 'repeating a change is not logged')
})

test('a user cannot clear their own disabled state through the profile endpoint', async () => {
  const userId = await createUser()
  const cookie = (await signIn(userId)).headers.getSetCookie().map((value) => value.split(';')[0]).join('; ')
  const response = await auth.handler(new Request('http://localhost:3000/api/auth/update-user', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', cookie }, body: JSON.stringify({ name: 'x', disabledAt: '2020-01-01T00:00:00.000Z' }),
  }))
  assert.notEqual(response.status, 401)
  assert.equal((await database.client.query('SELECT "disabledAt" FROM "user" WHERE "id" = $1', [userId])).rows[0].disabledAt, null)
})

test('administrators cannot disable themselves or each other at the same moment', async () => {
  const [a, b, user] = [await createUser('admin'), await createUser('admin'), await createUser()]
  await assert.rejects(status.setUserDisabled({ actorId: a, userId: a, disabled: true, reason }), { code: 'cannot_disable_self' })
  await assert.rejects(status.setUserDisabled({ actorId: user, userId: a, disabled: true, reason }), { status: 403 })
  const results = await Promise.allSettled([
    status.setUserDisabled({ actorId: a, userId: b, disabled: true, reason }),
    status.setUserDisabled({ actorId: b, userId: a, disabled: true, reason }),
  ])
  assert.deepEqual(results.map((result) => result.status).sort(), ['fulfilled', 'rejected'])
  assert.equal(await status.setUserDisabled({ actorId: results[0].status === 'fulfilled' ? a : b, userId: 'missing', disabled: true, reason }), null)
})

test('a project is told that a user is disabled and gets no plans or permissions', async () => {
  const [actorId, userId] = [await createUser('admin'), await createUser()]
  await database.client.query(`INSERT INTO "account" ("id", "accountId", "providerId", "userId") VALUES ($1, $2, 'profilehub', $3)`, [randomUUID(), `sub-${userId}`, userId])
  await database.client.query(`INSERT INTO "projects" ("id", "code", "name") VALUES ($1, $2, 'Shop')`, [userId, `p-${userId.slice(0, 8)}`])
  await database.client.query(`INSERT INTO "subscription_plans" ("id", "name", "isDefault") VALUES ('free', 'Free', true)`)
  const read = async () => {
    const result = await readProjectEntitlements(userId, `sub-${userId}`)
    return { disabled: result?.disabled, plans: result?.plans.length }
  }
  assert.deepEqual(await read(), { disabled: false, plans: 1 })
  await status.setUserDisabled({ actorId, userId, disabled: true, reason })
  assert.deepEqual(await read(), { disabled: true, plans: 0 })
})

test('the status input needs an explicit state and a reason', () => {
  assert.equal(status.parseUserStatusInput({ disabled: 'true', reason }).ok, false)
  assert.equal(status.parseUserStatusInput({ disabled: true, reason: '短' }).ok, false)
  assert.deepEqual(status.parseUserStatusInput({ disabled: true, reason: ` ${reason} ` }), { ok: true, value: { disabled: true, reason } })
})
