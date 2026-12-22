import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

const ORIGIN = 'http://localhost:3000'
let database: TestSchema
let provider: Server
let auth: typeof import('../../lib/auth.ts')['auth']
let sessionCookie = ''
/** The identity that signs in at the provider next, and the nonce of that sign-in. */
let identity = { sub: '', email: '', email_verified: false }
let nonce: string | null = null
let scope = ''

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
    GITHUB_CLIENT_ID: 'github',
    GITHUB_CLIENT_SECRET: 'github',
    PROFILEHUB_ISSUER_URL: issuer,
    PROFILEHUB_CLIENT_ID: 'accesshub',
    PROFILEHUB_CLIENT_SECRET: 'secret',
    PROFILEHUB_ADMIN_ROLE: 'admin',
  })
  auth = (await import('../../lib/auth.ts')).auth
  await database.client.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ('admin', 'Admin', 'admin@example.test', true), ('other', 'Other', 'other@example.test', true)`)
  await database.client.query(`INSERT INTO "session" (id, token, "userId", "expiresAt", "strongAuthAt") VALUES ('s1', 'token-1', 'admin', now() + interval '1 day', now() AT TIME ZONE 'UTC')`)
  const context = await auth.$context
  const signature = createHmac('sha256', context.secret).update('token-1').digest('base64')
  sessionCookie = `${context.authCookies.sessionToken.name}=${encodeURIComponent(`token-1.${signature}`)}`
})
after(async () => { provider?.close(); await database?.drop() })

/** Goes to the provider and back; returns where the browser ends up. */
async function roundTrip(path: string, cookie: string) {
  const start = await auth.handler(new Request(`${ORIGIN}/api/auth${path}`, {
    method: 'POST',
    headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'profilehub', callbackURL: '/account/connections', errorCallbackURL: '/account/connections', disableRedirect: true }),
  }))
  const { url } = await start.json() as { url: string }
  assert.equal(start.status, 200)
  const authorize = new URL(url)
  nonce = authorize.searchParams.get('nonce')
  scope = authorize.searchParams.get('scope') ?? ''
  const callback = new URL(authorize.searchParams.get('redirect_uri')!)
  callback.search = new URLSearchParams({ code: 'code', state: authorize.searchParams.get('state')! }).toString()
  const cookies = [cookie, ...start.headers.getSetCookie().map((value) => value.split(';')[0])].filter(Boolean).join('; ')
  const end = await auth.handler(new Request(callback, { headers: { cookie: cookies } }))
  return new URL(end.headers.get('location')!, ORIGIN)
}
const owners = async () => (await database.client.query(`SELECT "accountId", "userId" FROM "account" WHERE "providerId" = 'profilehub' ORDER BY "accountId"`)).rows

test('an unverified ProfileHub email does not sign in to the account with that email', async () => {
  identity = { sub: 'sub-1', email: 'admin@example.test', email_verified: false }
  assert.equal((await roundTrip('/sign-in/social', '')).searchParams.get('error'), 'account_not_linked')
  identity.email_verified = true
  assert.equal((await roundTrip('/sign-in/social', '')).searchParams.get('error'), 'account_not_linked')
  assert.deepEqual(await owners(), [])
})

test('a signed-in user links a ProfileHub identity whose email is unverified', async () => {
  identity = { sub: 'sub-1', email: 'someone@example.test', email_verified: false }
  const end = await roundTrip('/link-social', sessionCookie)
  assert.equal(end.searchParams.get('error'), null)
  assert.equal(end.pathname, '/account/connections')
  assert.deepEqual(await owners(), [{ accountId: 'sub-1', userId: 'admin' }])
  const { rows } = await database.client.query(`SELECT email FROM "user" WHERE id = 'admin'`)
  assert.equal(rows[0].email, 'admin@example.test')
})

test('an identity of another account is not taken over', async () => {
  await database.client.query(`INSERT INTO "account" (id, "accountId", "providerId", "userId") VALUES ('a2', 'sub-2', 'profilehub', 'other')`)
  identity = { sub: 'sub-2', email: 'other@example.test', email_verified: true }
  assert.equal((await roundTrip('/link-social', sessionCookie)).searchParams.get('error'), 'account_already_linked_to_different_user')
  assert.deepEqual((await owners()).at(-1), { accountId: 'sub-2', userId: 'other' })
})

test('a ProfileHub sign-in asks for the roles and reads them with the new tokens', async () => {
  await database.client.query(`UPDATE "account" SET "roleCodes" = '[]', "rolesCheckedAt" = now() AT TIME ZONE 'UTC' WHERE "accountId" = 'sub-1'`)
  identity = { sub: 'sub-1', email: 'someone@example.test', email_verified: false }
  assert.equal((await roundTrip('/sign-in/social', '')).searchParams.get('error'), null)
  assert.ok(scope.split(' ').includes('permissions'))
  const { rows } = await database.client.query(`SELECT "roleCodes" FROM "account" WHERE "accountId" = 'sub-1'`)
  assert.deepEqual(rows[0].roleCodes, ['admin'])
})

test('ProfileHub tokens are only taken from its callback, not from the request', async () => {
  const stored = async () => (await database.client.query(`SELECT "accessToken" FROM "account" WHERE "accountId" = 'sub-1'`)).rows[0].accessToken
  const before = await stored()
  for (const [path, cookie] of [['/sign-in/social', ''], ['/link-social', sessionCookie]]) {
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
