import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

const LOGOUT = 'http://schemas.openid.net/event/backchannel-logout'
const DISABLED = 'https://schemas.openid.net/secevent/risc/event-type/account-disabled'
const PURGED = 'https://schemas.openid.net/secevent/risc/event-type/account-purged'
const password = 'a-long-test-password'

let database: TestSchema
let provider: Server
let issuer: string
let signingKey: { kid: string; privateKey: CryptoKey }
const publishedKeys: object[] = []
let keys: typeof import('../../lib/api-keys.ts')
let suspension: typeof import('../../lib/user-suspension.ts')
let auth: typeof import('../../lib/auth.ts').auth
let receive: typeof import('../../app/api/auth-events/backchannel-logout/route.ts').POST

async function rotateKey() {
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  signingKey = { kid: randomUUID(), privateKey }
  publishedKeys.push({ ...await exportJWK(publicKey), kid: signingKey.kid, alg: 'RS256', use: 'sig' })
}

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  await rotateKey()
  provider = createServer((request, response) => {
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(request.url === '/keys' ? { keys: publishedKeys } : { issuer, jwks_uri: `${issuer}/keys`, authorization_endpoint: `${issuer}/a`, token_endpoint: `${issuer}/t` }))
  })
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve))
  issuer = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`
  Object.assign(process.env, {
    DATABASE_URL: database.url,
    SERVICE_CREDENTIALS_KEY: 'integration-test-credentials-key-0123456789',
    BETTER_AUTH_SECRET: 'integration-test-auth-secret-0123456789',
    BETTER_AUTH_URL: 'http://localhost:3000',
    PROFILEHUB_ISSUER_URL: issuer, PROFILEHUB_CLIENT_ID: 'accesshub', PROFILEHUB_CLIENT_SECRET: 'x',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', SMTP_USER: 'x', SMTP_PASS: 'x', SMTP_FROM: 'x@example.com',
  })
  keys = await import('../../lib/api-keys.ts')
  suspension = await import('../../lib/user-suspension.ts')
  ;({ auth } = await import('../../lib/auth.ts'))
  ;({ POST: receive } = await import('../../app/api/auth-events/backchannel-logout/route.ts'))
})
after(async () => { provider?.close(); await database?.drop() })

const now = () => Math.floor(Date.now() / 1000)

async function createUser() {
  const id = randomUUID()
  const { password: hasher } = await auth.$context
  await database.client.query('INSERT INTO "user" ("id", "name", "email", "emailVerified") VALUES ($1, $1, $2, true)', [id, `${id}@example.com`])
  await database.client.query(`INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password") VALUES ($1, $1, 'credential', $1, $2)`, [id, await hasher.hash(password)])
  await database.client.query(`INSERT INTO "account" ("id", "accountId", "providerId", "userId") VALUES ($1, $2, 'profilehub', $3)`, [randomUUID(), `sub-${id}`, id])
  return id
}

/** What a ProfileHub sign-in leaves on the linked identity before the session is created. */
async function storeIdToken(userId: string, iat: number) {
  const token = await new SignJWT({}).setProtectedHeader({ alg: 'RS256' }).setIssuedAt(iat).sign(signingKey.privateKey)
  await database.client.query(`UPDATE "account" SET "idToken" = $1 WHERE "accountId" = $2`, [token, `sub-${userId}`])
}

// Each call comes from its own address, so the sign-in rate limit does not apply.
let address = 0
const signIn = (id: string) => auth.handler(new Request('http://localhost:3000/api/auth/sign-in/email', {
  method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', 'cf-connecting-ip': `203.0.113.${address += 1}` }, body: JSON.stringify({ email: `${id}@example.com`, password }),
}))
const sessionCount = async (id: string) => (await database.client.query('SELECT 1 FROM "session" WHERE "userId" = $1', [id])).rowCount
const disabledAt = async (id: string) => (await database.client.query('SELECT "disabledAt" FROM "account" WHERE "accountId" = $1', [`sub-${id}`])).rows[0].disabledAt

type Overrides = { claims?: Record<string, unknown>; header?: Record<string, unknown>; key?: CryptoKey }
function notice(userId: string, toe: number, events: string[] = [LOGOUT, DISABLED], { claims, header, key }: Overrides = {}) {
  return new SignJWT({ iss: issuer, aud: 'accesshub', sub: `sub-${userId}`, iat: now(), exp: now() + 120, jti: randomUUID(), toe, events: Object.fromEntries(events.map((event) => [event, {}])), ...claims })
    .setProtectedHeader({ alg: 'RS256', typ: 'logout+jwt', kid: signingKey.kid, ...header }).sign(key ?? signingKey.privateKey)
}
const send = async (token: string) => (await receive(new Request('https://hub.example/api/auth-events/backchannel-logout', { method: 'POST', body: new URLSearchParams({ logout_token: token }) }))).status

test('a disabled account is signed out and refused until a newer ProfileHub sign-in', async () => {
  const [userId, other] = [await createUser(), await createUser()]
  await signIn(userId); await signIn(other)
  const token = await keys.getDefaultApiKeyToken(userId)
  const toe = now()
  await storeIdToken(userId, toe)

  assert.equal(await send(await notice(userId, toe)), 204)
  assert.equal(await sessionCount(userId), 0)
  assert.equal(await sessionCount(other), 1)
  await assert.rejects(keys.authenticateApiKey(token), { code: 'account_disabled' })
  const refused = await signIn(userId)
  assert.equal(refused.status, 403, 'an ID token of the same second does not lift it')
  assert.equal((await refused.json()).code, 'ACCOUNT_DISABLED')
  assert.equal(await sessionCount(userId), 0)

  await storeIdToken(userId, toe + 1)
  assert.equal((await signIn(userId)).status, 200)
  assert.equal(await disabledAt(userId), null)
  assert.equal((await keys.authenticateApiKey(token))?.userId, userId)

  await database.client.query(`UPDATE "session" SET "createdAt" = $1 WHERE "userId" = $2`, [new Date((toe + 5) * 1000).toISOString(), userId])
  assert.equal(await send(await notice(userId, toe)), 204)
  assert.equal(await sessionCount(userId), 1, 'a late retry changes nothing')
  assert.equal(await disabledAt(userId), null)
  const { rows } = await database.client.query(`SELECT "action" FROM "activity_logs" WHERE "resourceId" = $1 ORDER BY "createdAt"`, [userId])
  assert.deepEqual(rows.map((row) => row.action), ['user.account_disabled', 'user.account_restored'])
})

test('deleting an account disables it too, and an older notice never moves the time back', async () => {
  const userId = await createUser()
  const toe = now()
  assert.equal(await send(await notice(userId, toe, [LOGOUT, PURGED])), 204)
  assert.equal(await send(await notice(userId, toe - 100)), 204)
  await storeIdToken(userId, toe - 50)
  assert.equal((await signIn(userId)).status, 403)
})

test('ProfileHub and an administrator do not lift each other', async () => {
  const [actorId, userId] = [await createUser(), await createUser()]
  const token = await keys.getDefaultApiKeyToken(userId)
  const toe = now()
  await suspension.setUserSuspended({ actorId, userId, suspended: true, reason: '滥用接口' })
  await send(await notice(userId, toe))
  await storeIdToken(userId, toe + 1)
  assert.equal((await signIn(userId)).status, 200)
  await assert.rejects(keys.authenticateApiKey(token), { code: 'user_suspended' })

  await send(await notice(userId, toe + 10))
  await suspension.setUserSuspended({ actorId, userId, suspended: false, reason: '误操作' })
  await assert.rejects(keys.authenticateApiKey(token), { code: 'account_disabled' })
  const { db } = await import('../../lib/db/index.ts')
  await assert.rejects(suspension.assertNotSuspended(db, userId), { code: 'account_disabled' })
})

test('a plain logout ends only sessions up to its time', async () => {
  const userId = await createUser()
  await signIn(userId); await signIn(userId)
  const toe = now()
  await database.client.query(`UPDATE "session" SET "createdAt" = $1 WHERE "id" = (SELECT "id" FROM "session" WHERE "userId" = $2 LIMIT 1)`, [new Date((toe + 1) * 1000).toISOString(), userId])
  await database.client.query(`UPDATE "session" SET "createdAt" = $1 WHERE "userId" = $2 AND "createdAt" <> $3`, [new Date(toe * 1000 + 900).toISOString(), userId, new Date((toe + 1) * 1000).toISOString()])
  assert.equal(await send(await notice(userId, toe, [LOGOUT])), 204)
  assert.equal(await sessionCount(userId), 1)
  assert.equal(await disabledAt(userId), null)
})

test('an unknown subject is accepted, and invalid tokens change nothing', async () => {
  const userId = await createUser()
  await signIn(userId)
  assert.equal(await send(await notice(randomUUID(), now())), 204)

  const { privateKey } = await generateKeyPair('RS256')
  const invalid: [string, Promise<string>][] = [
    ['wrong signature', notice(userId, now(), undefined, { key: privateKey })],
    ['ID token type', notice(userId, now(), undefined, { header: { typ: 'JWT' } })],
    ['other audience', notice(userId, now(), undefined, { claims: { aud: 'another-app' } })],
    ['other issuer', notice(userId, now(), undefined, { claims: { iss: 'https://evil.example' } })],
    ['expired', notice(userId, now(), undefined, { claims: { exp: now() - 60 } })],
    ['nonce', notice(userId, now(), undefined, { claims: { nonce: 'x' } })],
    ['no toe', notice(userId, now(), undefined, { claims: { toe: undefined } })],
    ['toe as text', notice(userId, now(), undefined, { claims: { toe: '1' } })],
    ['no logout event', notice(userId, now(), [DISABLED])],
    ['not a token', Promise.resolve('x')],
    ['empty', Promise.resolve('')],
  ]
  for (const [name, token] of invalid) assert.equal(await send(await token), 400, name)
  assert.equal(await sessionCount(userId), 1)
})

test('a user cannot unlink ProfileHub to escape a notice', async () => {
  const userId = await createUser()
  const token = await keys.getDefaultApiKeyToken(userId)
  const cookie = (await signIn(userId)).headers.getSetCookie().map((value) => value.split(';')[0]).join('; ')
  await database.client.query(`UPDATE "session" SET "strongAuthAt" = now() AT TIME ZONE 'UTC' WHERE "userId" = $1`, [userId])
  const afdianId = randomUUID()
  await database.client.query(`INSERT INTO "account" ("id", "accountId", "providerId", "userId") VALUES ($1, $1, 'afdian', $2)`, [afdianId, userId])
  const { rows: [{ id: profileHubId }] } = await database.client.query('SELECT "id" FROM "account" WHERE "accountId" = $1', [`sub-${userId}`])

  const unlink = (accountId: string) => auth.handler(new Request('http://localhost:3000/api/auth/unlink-account', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', cookie }, body: JSON.stringify({ accountId }),
  }))
  const refused = await unlink(profileHubId)
  assert.deepEqual([refused.status, (await refused.json()).code], [403, 'PROFILEHUB_IDENTITY_REQUIRED'])
  // The account page calls the endpoint from the server, where the same rule applies.
  await assert.rejects(auth.api.unlinkAccount({ body: { accountId: profileHubId }, headers: new Headers({ cookie }) }), { body: { code: 'PROFILEHUB_IDENTITY_REQUIRED', message: 'ProfileHub 是统一账号，绑定后不能自行解除。如果绑错了账号，请联系管理员。' } })
  assert.equal((await unlink(afdianId)).status, 200, 'other identities can still be unlinked')

  assert.equal(await send(await notice(userId, now())), 204)
  assert.equal(await sessionCount(userId), 0)
  await assert.rejects(keys.authenticateApiKey(token), { code: 'account_disabled' })
})

// Keep this last: the new key stays unknown for up to 30 seconds.
test('an unknown key asks for a retry instead of rejecting the notice', async () => {
  const userId = await createUser()
  await rotateKey()
  // The keys were just read, and are read again at most every 30 seconds.
  assert.equal(await send(await notice(userId, now())), 503)
  assert.equal(await disabledAt(userId), null)
})
