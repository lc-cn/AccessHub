import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let keys: typeof import('../../lib/api-keys.ts')
let getAccountApiKeys: typeof import('../../lib/account/read-models.ts').getAccountApiKeys

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  // lib/db opens its pool lazily from DATABASE_URL, on the first query.
  process.env.DATABASE_URL = database.url
  process.env.SERVICE_CREDENTIALS_KEY = 'integration-test-credentials-key-0123456789'
  keys = await import('../../lib/api-keys.ts')
  ;({ getAccountApiKeys } = await import('../../lib/account/read-models.ts'))
})
after(() => database?.drop())

async function createUser() {
  const userId = randomUUID()
  await database.client.query('INSERT INTO "user" ("id", "name", "email") VALUES ($1, $1, $1)', [userId])
  return userId
}

async function defaultKeys(userId: string) {
  const { rows } = await database.client.query<{ id: string; active: boolean; hasSecret: boolean }>(
    `SELECT "id", "revokedAt" IS NULL AS active, "secretEncrypted" IS NOT NULL AS "hasSecret" FROM "api_keys" WHERE "userId" = $1 AND "kind" = 'default'`, [userId])
  return rows
}

async function revocationLogs(userId: string) {
  const { rows } = await database.client.query<{ actorId: string; detail: string }>(
    `SELECT "actorId", "detail" FROM "activity_logs" WHERE "action" = 'user.api_key.revoked' AND "resourceId" = $1`, [userId])
  return rows
}

test('replacing the default key rejects the old token and accepts the new one', async () => {
  const userId = await createUser()
  const custom = await keys.createApiKey(userId, { name: 'custom', expiresAt: null })
  const oldToken = await keys.getDefaultApiKeyToken(userId)
  assert.equal((await keys.authenticateApiKey(oldToken))?.userId, userId)

  const rotated = await keys.rotateDefaultApiKey(userId)
  assert.notEqual(rotated.token, oldToken)
  assert.equal(await keys.authenticateApiKey(oldToken), null)
  assert.deepEqual(await keys.authenticateApiKey(rotated.token), { userId, apiKeyId: rotated.apiKey.id })
  assert.equal(await keys.getDefaultApiKeyToken(userId), rotated.token)
  assert.ok(await keys.authenticateApiKey(custom.token), 'custom keys are untouched')

  assert.deepEqual(Object.keys(rotated.apiKey).sort(), ['createdAt', 'expiresAt', 'id', 'kind', 'lastUsedAt', 'name', 'prefix', 'revokedAt'])
  const rows = await defaultKeys(userId)
  assert.equal(rows.length, 2)
  assert.ok(rows.every((row) => row.hasSecret === row.active), 'a revoked key keeps no recoverable secret')
})

test('replacing works when no default key exists yet', async () => {
  const userId = await createUser()
  const { token } = await keys.rotateDefaultApiKey(userId)
  assert.equal(await keys.getDefaultApiKeyToken(userId), token)
})

test('concurrent rotations and first uses leave exactly one active default key', async () => {
  for (let round = 0; round < 5; round += 1) {
    const userId = await createUser()
    const [rotations] = await Promise.all([
      Promise.all(Array.from({ length: 8 }, () => keys.rotateDefaultApiKey(userId))),
      Promise.all(Array.from({ length: 4 }, () => keys.ensureDefaultApiKey(userId))),
    ])
    const active = (await defaultKeys(userId)).filter((row) => row.active)
    assert.equal(active.length, 1)
    const accepted = (await Promise.all(rotations.map(({ token }) => keys.authenticateApiKey(token)))).filter(Boolean)
    assert.deepEqual(accepted, [{ userId, apiKeyId: active[0].id }])
  }
})

test('rotation also replaces a default key that ensureDefaultApiKey commits midway', async () => {
  const userId = await createUser()
  // An uncommitted insert is invisible to the rotation's UPDATE but blocks its INSERT.
  await database.client.query('BEGIN')
  const racing = randomUUID()
  await database.client.query(`INSERT INTO "api_keys" ("id", "userId", "name", "kind", "prefix", "keyHash") VALUES ($1, $2, 'racing', 'default', 'x', $1)`, [racing, userId])
  const rotation = keys.rotateDefaultApiKey(userId)
  await new Promise((resolve) => setTimeout(resolve, 300))
  await database.client.query('COMMIT')
  const { apiKey } = await rotation
  const rows = await defaultKeys(userId)
  assert.deepEqual(rows.filter((row) => row.active).map((row) => row.id), [apiKey.id])
  assert.equal(rows.length, 2)
})

test('an administrator revokes only a key belonging to the given user', async () => {
  const [actorId, owner, other] = [await createUser(), await createUser(), await createUser()]
  const target = await keys.createApiKey(owner, { name: 'leaked', expiresAt: null })
  const sibling = await keys.createApiKey(owner, { name: 'sibling', expiresAt: null })

  assert.equal(await keys.revokeApiKeyAsAdmin({ actorId, userId: other, keyId: target.apiKey.id }), null)
  assert.ok(await keys.authenticateApiKey(target.token))
  assert.deepEqual([...await revocationLogs(owner), ...await revocationLogs(other)], [])

  assert.equal((await keys.revokeApiKeyAsAdmin({ actorId, userId: owner, keyId: target.apiKey.id }))?.id, target.apiKey.id)
  assert.equal(await keys.authenticateApiKey(target.token), null)
  assert.ok(await keys.authenticateApiKey(sibling.token))
  assert.equal(await keys.revokeApiKeyAsAdmin({ actorId, userId: owner, keyId: target.apiKey.id }), null)

  const logs = await revocationLogs(owner)
  assert.equal(logs.length, 1)
  assert.equal(logs[0].actorId, actorId)
  assert.match(logs[0].detail, /leaked/)
  assert.equal(logs[0].detail.includes(target.token), false)
})

test('the owner gets a fresh default key after an administrator revokes it', async () => {
  const [actorId, userId] = [await createUser(), await createUser()]
  const oldToken = await keys.getDefaultApiKeyToken(userId)
  const { id: keyId } = await keys.ensureDefaultApiKey(userId)
  assert.ok(await keys.revokeApiKeyAsAdmin({ actorId, userId, keyId }))
  assert.equal(await keys.authenticateApiKey(oldToken), null)
  const freshToken = await keys.getDefaultApiKeyToken(userId)
  assert.notEqual(freshToken, oldToken)
  assert.ok(await keys.authenticateApiKey(freshToken))
})

test('revoked keys never push an active key out of the account list', async () => {
  const userId = await createUser()
  const custom = await keys.createApiKey(userId, { name: 'oldest', expiresAt: null })
  await database.client.query(`INSERT INTO "api_keys" ("id", "userId", "name", "kind", "prefix", "keyHash", "revokedAt", "createdAt")
    SELECT $1 || n, $1, 'revoked', 'default', 'x', $1 || n, now(), now() + interval '1 day' FROM generate_series(1, 120) n`, [userId])
  assert.equal((await getAccountApiKeys(userId))[0].id, custom.apiKey.id)
})
