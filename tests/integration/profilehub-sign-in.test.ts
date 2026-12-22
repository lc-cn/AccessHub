import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, test } from 'node:test'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

const ORIGIN = 'http://localhost:3000'
let database: TestSchema
let provider: Server
let auth: typeof import('../../lib/auth.ts')['auth']
/** The identity that signs in at the provider next, and the nonce of that sign-in. */
let identity: { sub: string; email: string; email_verified: boolean; auth_time?: number } = { sub: '', email: '', email_verified: false }
let nonce: string | null = null
let scope = ''
let request = new URLSearchParams()
const cookies: Record<string, string> = {}

before(async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const jwk = { ...await exportJWK(publicKey), kid: 'key-1', alg: 'RS256', use: 'sig' }
  let issuer = ''
  provider = createServer(async (request, response) => {
    response.setHeader('content-type', 'application/json')
    const path = new URL(request.url!, issuer).pathname
    if (path === '/jwks') return response.end(JSON.stringify({ keys: [jwk] }))
    if (path === '/userinfo') return response.end(JSON.stringify({ ...identity, name: 'User' }))
    if (path === '/oauth/userinfo') return response.end(JSON.stringify({ sub: identity.sub, role_codes: ['admin'] }))
    if (path === '/token') {
      const idToken = await new SignJWT({ ...identity, name: 'User', ...(nonce ? { nonce } : {}) })
        .setProtectedHeader({ alg: 'RS256', kid: 'key-1' }).setIssuer(issuer).setAudience('accesshub').setIssuedAt().setExpirationTime('5m').sign(privateKey)
      return response.end(JSON.stringify({ access_token: await new SignJWT({ sub: identity.sub }).setProtectedHeader({ alg: 'RS256', kid: 'key-1' }).setAudience('accesshub').sign(privateKey), token_type: 'Bearer', expires_in: 300, id_token: idToken, scope: 'openid profile email' }))
    }
    response.end(JSON.stringify({
      issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`, userinfo_endpoint: `${issuer}/userinfo`,
      response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'],
    }))
  })
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve))
  issuer = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`

  database = await createTestSchema()
  const init = await runDbInit(database.url)
  assert.equal(init.code, 0, init.stderr)
  Object.assign(process.env, {
    DATABASE_URL: database.url,
    BETTER_AUTH_URL: ORIGIN,
    BETTER_AUTH_SECRET: 'profilehub-link-test-secret-0123456789',
    SERVICE_CREDENTIALS_KEY: 'integration-test-credentials-key-0123456789',
    PROFILEHUB_ISSUER_URL: issuer,
    PROFILEHUB_CLIENT_ID: 'accesshub',
    PROFILEHUB_CLIENT_SECRET: 'secret',
    PROFILEHUB_ADMIN_ROLE: 'admin',
  })
  auth = (await import('../../lib/auth.ts')).auth
  await database.client.query(`INSERT INTO "user" (id, name, email, "emailVerified", role) VALUES
    ('admin', 'Admin', 'admin@example.test', true, 'admin'), ('old', 'Old', 'old@example.test', true, 'user'),
    ('unverified', 'Unverified', 'unverified@example.test', false, 'user'), ('taken', 'Taken', 'taken@example.test', true, 'user')`)
  await database.client.query(`INSERT INTO "account" (id, "accountId", "providerId", "userId") VALUES
    ('a1', 'sub-admin', 'profilehub', 'admin'), ('a2', 'sub-taken', 'profilehub', 'taken'), ('a3', '42', 'github', 'old')`)
  const context = await auth.$context
  for (const userId of ['admin', 'old']) {
    const signature = createHmac('sha256', context.secret).update(`token-${userId}`).digest('base64')
    cookies[userId] = `${context.authCookies.sessionToken.name}=${encodeURIComponent(`token-${userId}.${signature}`)}`
  }
})
beforeEach(async () => {
  await database.client.query('DELETE FROM "session"')
  await database.client.query(`INSERT INTO "session" (id, token, "userId", "expiresAt") VALUES ('s-admin', 'token-admin', 'admin', now() + interval '1 day'), ('s-old', 'token-old', 'old', now() + interval '1 day')`)
})
after(async () => { provider?.close(); await database?.drop() })

/** Goes to the provider and back; returns where the browser ends up. */
async function roundTrip(path: string, cookie = '', extra: object = {}) {
  const start = await auth.handler(new Request(`${ORIGIN}/api/auth${path}`, {
    method: 'POST',
    headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'profilehub', callbackURL: '/account/connections', errorCallbackURL: '/account/connections', disableRedirect: true, ...extra }),
  }))
  const { url } = await start.json() as { url: string }
  assert.equal(start.status, 200)
  const authorize = new URL(url)
  request = authorize.searchParams
  nonce = authorize.searchParams.get('nonce')
  scope = authorize.searchParams.get('scope') ?? ''
  const callback = new URL(authorize.searchParams.get('redirect_uri')!)
  callback.search = new URLSearchParams({ code: 'code', state: authorize.searchParams.get('state')! }).toString()
  const jar = [cookie, ...start.headers.getSetCookie().map((value) => value.split(';')[0])].filter(Boolean).join('; ')
  const end = await auth.handler(new Request(callback, { headers: { cookie: jar } }))
  return new URL(end.headers.get('location')!, ORIGIN)
}
const seconds = (minutesAgo: number) => Math.floor(Date.now() / 1000) - minutesAgo * 60
const owner = async (sub: string) => (await database.client.query(`SELECT "userId" FROM "account" WHERE "providerId" = 'profilehub' AND "accountId" = $1`, [sub])).rows[0]?.userId
/** Minutes since the recorded ProfileHub sign-in of the user's newest session, or null. */
const strongAge = async (userId: string) => {
  const { rows } = await database.client.query(`SELECT "strongAuthMethod" AS method, round(extract(epoch FROM (now() AT TIME ZONE 'UTC') - "strongAuthAt") / 60)::int AS age FROM "session" WHERE "userId" = $1 ORDER BY "createdAt" DESC LIMIT 1`, [userId])
  return rows[0]?.method === 'profilehub' ? rows[0].age : null
}

test('an account from before ProfileHub is claimed only when both emails are verified', async () => {
  identity = { sub: 'sub-old', email: 'old@example.test', email_verified: false }
  assert.equal((await roundTrip('/sign-in/social')).searchParams.get('error'), 'account_not_linked')
  identity = { sub: 'sub-unverified', email: 'unverified@example.test', email_verified: true }
  assert.equal((await roundTrip('/sign-in/social')).searchParams.get('error'), 'account_not_linked')
  assert.equal(await owner('sub-old'), undefined)
  assert.equal(await owner('sub-unverified'), undefined)

  identity = { sub: 'sub-old', email: 'old@example.test', email_verified: true }
  assert.equal((await roundTrip('/sign-in/social')).searchParams.get('error'), null)
  assert.equal(await owner('sub-old'), 'old')
  const { rows } = await database.client.query(`SELECT "providerId" FROM "account" WHERE "userId" = 'old' ORDER BY "providerId"`)
  assert.deepEqual(rows.map((row) => row.providerId), ['github', 'profilehub'])
})

test('an account is claimed once, and never an administrator', async () => {
  identity = { sub: 'sub-second', email: 'taken@example.test', email_verified: true }
  assert.equal((await roundTrip('/sign-in/social')).searchParams.get('error'), 'profilehub_account_mismatch')
  await database.client.query(`UPDATE "account" SET "providerId" = 'parked' WHERE id = 'a1'`)
  identity = { sub: 'sub-second', email: 'admin@example.test', email_verified: true }
  assert.equal((await roundTrip('/sign-in/social')).searchParams.get('error'), 'account_not_linked')
  await database.client.query(`UPDATE "account" SET "providerId" = 'profilehub' WHERE id = 'a1'`)
  assert.equal(await owner('sub-second'), undefined)
})

test('a session remembers when its user last signed in at ProfileHub', async () => {
  identity = { sub: 'sub-new', email: 'new@example.test', email_verified: false, auth_time: seconds(120) }
  assert.equal((await roundTrip('/sign-in/social')).searchParams.get('error'), null)
  const userId = await owner('sub-new')
  assert.equal(await strongAge(userId), 120)
  identity.auth_time = seconds(1)
  await roundTrip('/sign-in/social')
  assert.equal(await strongAge(userId), 1)
})

test('confirming again with the linked account keeps the session and refreshes it', async () => {
  // The email may be unverified or changed: the subject decides.
  identity = { sub: 'sub-admin', email: 'changed@example.test', email_verified: false, auth_time: seconds(0) }
  const end = await roundTrip('/link-social', cookies.admin, { additionalParams: { max_age: '600', login_hint: 'sub-admin' } })
  assert.equal(end.searchParams.get('error'), null)
  assert.deepEqual([request.get('max_age'), request.get('login_hint')], ['600', 'sub-admin'])
  assert.equal(await strongAge('admin'), 0)
  const { rows } = await database.client.query(`SELECT id FROM "session" WHERE "userId" = 'admin'`)
  assert.deepEqual(rows, [{ id: 's-admin' }])

  // A round trip without a new sign-in does not make the session recent.
  identity.auth_time = seconds(60)
  await roundTrip('/link-social', cookies.admin)
  assert.equal(await strongAge('admin'), 60)
})

test('confirming with another ProfileHub account fails and leaves the session as it was', async () => {
  for (const sub of ['sub-taken', 'sub-unknown']) {
    identity = { sub, email: 'admin@example.test', email_verified: true, auth_time: seconds(0) }
    assert.equal((await roundTrip('/link-social', cookies.admin)).searchParams.get('error'), 'profilehub_account_mismatch', sub)
    assert.equal(await strongAge('admin'), null)
  }
  assert.equal(await owner('sub-taken'), 'taken')
  assert.equal(await owner('sub-unknown'), undefined)
})

test('a ProfileHub sign-in asks for the roles and reads them with the new tokens', async () => {
  await database.client.query(`UPDATE "account" SET "roleCodes" = '[]', "rolesCheckedAt" = now() AT TIME ZONE 'UTC' WHERE "accountId" = 'sub-admin'`)
  identity = { sub: 'sub-admin', email: 'someone@example.test', email_verified: false }
  assert.equal((await roundTrip('/sign-in/social')).searchParams.get('error'), null)
  assert.ok(scope.split(' ').includes('permissions'))
  const { rows } = await database.client.query(`SELECT "roleCodes" FROM "account" WHERE "accountId" = 'sub-admin'`)
  assert.deepEqual(rows[0].roleCodes, ['admin'])
})

test('ProfileHub tokens are only taken from its callback, not from the request', async () => {
  const stored = async () => (await database.client.query(`SELECT "accessToken" FROM "account" WHERE "accountId" = 'sub-admin'`)).rows[0].accessToken
  const before = await stored()
  for (const [path, cookie] of [['/sign-in/social', ''], ['/link-social', cookies.admin]]) {
    const response = await auth.handler(new Request(`${ORIGIN}/api/auth${path}`, {
      method: 'POST',
      // Its own address, so that the sign-in rate limit does not apply.
      headers: { cookie, origin: ORIGIN, 'cf-connecting-ip': '203.0.113.7', 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'profilehub', idToken: { token: 'x.y.z', accessToken: 'other' } }),
    }))
    assert.equal(response.status, 403)
    assert.equal((await response.json() as { code: string }).code, 'PROVIDER_TOKEN_REFUSED')
  }
  assert.equal(await stored(), before)
})
