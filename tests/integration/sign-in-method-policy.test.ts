import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { after, before, beforeEach, test } from 'node:test'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

// Next expects its server runtime to provide this global.
Object.assign(globalThis, { AsyncLocalStorage })

const ORIGIN = 'http://localhost:3000'
let schema: TestSchema
let auth: typeof import('../../lib/auth.ts')['auth']
let cookie = ''

before(async () => {
  schema = await createTestSchema()
  const init = await runDbInit(schema.url)
  assert.equal(init.code, 0, init.stderr)
  Object.assign(process.env, {
    DATABASE_URL: schema.url,
    BETTER_AUTH_URL: ORIGIN,
    BETTER_AUTH_SECRET: 'sign-in-method-policy-test-0123456789',
    AFDIAN_OAUTH_CLIENT_ID: 'afdian',
    AFDIAN_OAUTH_CLIENT_SECRET: 'afdian',
    NEXT_PUBLIC_AFDIAN_URL: 'https://afdian.com/a/example',
  })
  auth = (await import('../../lib/auth.ts')).auth
  await schema.client.query(`INSERT INTO "${schema.name}"."user" (id, name, email, "emailVerified") VALUES ('u1', 'User', 'u1@example.test', true)`)
  const context = await auth.$context
  const { createHmac } = await import('node:crypto')
  const signature = createHmac('sha256', context.secret).update('token-1').digest('base64')
  cookie = `${context.authCookies.sessionToken.name}=${encodeURIComponent(`token-1.${signature}`)}`
})
beforeEach(async () => {
  await schema.client.query(`DELETE FROM "${schema.name}"."session"`)
  await schema.client.query(`INSERT INTO "${schema.name}"."session" (id, token, "userId", "expiresAt") VALUES ('s1', 'token-1', 'u1', now() + interval '1 day')`)
})
after(() => schema?.drop())

const setStrongAuth = (age: string | null) => schema.client.query(`UPDATE "${schema.name}"."session" SET "strongAuthAt" = (now() AT TIME ZONE 'UTC') - $1::interval`, [age])

async function call(path: string, body: object = {}, headers: Record<string, string> = { cookie }) {
  const response = await auth.handler(new Request(`${ORIGIN}/api/auth${path}`, {
    method: 'POST',
    headers: { ...headers, origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
  return { status: response.status, body: await response.json().catch(() => null) as { code?: string; message?: string; url?: string } | null }
}
const linkAfdian = (extra: object = {}) => call('/link-social', { provider: 'afdian', callbackURL: '/account/connections', disableRedirect: true, ...extra })

test('every other way to sign in is gone', async () => {
  await setStrongAuth('1 minute')
  const closed = ['/sign-up/email', '/sign-in/email', '/request-password-reset', '/reset-password', '/change-password', '/verify-password', '/send-verification-email', '/change-email', '/unlink-account',
    '/email-otp/send-verification-otp', '/sign-in/email-otp', '/two-factor/enable', '/two-factor/verify-totp', '/passkey/verify-registration', '/passkey/verify-authentication']
  for (const headers of [{ cookie }, {}] as Record<string, string>[]) {
    for (const path of closed) assert.equal((await call(path, { email: 'u1@example.test', password: 'password' }, headers)).status, 404, path)
    for (const provider of ['afdian', 'github']) assert.equal((await call('/sign-in/social', { provider }, headers)).body?.code, 'SIGN_IN_METHOD_RETIRED', provider)
  }
})

test('an ID token handed in directly is refused', async () => {
  await setStrongAuth('1 minute')
  for (const path of ['/sign-in/social', '/link-social']) {
    assert.equal((await call(path, { provider: 'profilehub', idToken: { token: 'x' } })).body?.code, 'SIGN_IN_METHOD_RETIRED', path)
  }
})

test('linking Afdian needs a recent sign-in at ProfileHub', async () => {
  for (const age of [null, '16 minutes']) {
    await setStrongAuth(age)
    const result = await linkAfdian()
    assert.deepEqual([result.status, result.body?.code], [403, 'strong_authentication_required'])
    // The pages recognise the reauthentication case by this word.
    assert.match(result.body?.message ?? '', /近期/)
  }
  await setStrongAuth('1 minute')
  const linked = await linkAfdian()
  assert.equal(linked.status, 200, JSON.stringify(linked.body))
})

/** Runs a route inside the request scope that next/headers reads. */
async function inRequest<T>(route: string, handler: () => Promise<T>): Promise<T> {
  const { workAsyncStorage } = (await import('next/dist/server/app-render/work-async-storage.external.js')).default
  const { workUnitAsyncStorage } = (await import('next/dist/server/app-render/work-unit-async-storage.external.js')).default
  return workAsyncStorage.run({ route } as never, () =>
    workUnitAsyncStorage.run({ type: 'request', phase: 'action', headers: new Headers({ cookie, origin: ORIGIN }) } as never, handler))
}

test('only the Afdian link can be removed, after a recent sign-in', async () => {
  await schema.client.query(`INSERT INTO "${schema.name}"."user" (id, name, email) VALUES ('u2', 'Other', 'u2@example.test')`)
  const { DELETE } = await import('../../app/api/account/identities/[id]/route.ts')
  await schema.client.query(`INSERT INTO "${schema.name}"."account" (id, "accountId", "providerId", "userId") VALUES ('hub', 'sub', 'profilehub', 'u1'), ('afd', '1', 'afdian', 'u1'), ('other', '2', 'afdian', 'u2')`)
  const unlink = (id: string) => inRequest('/api/account/identities/[id]', async () => (await DELETE(new Request(ORIGIN), { params: Promise.resolve({ id }) })).status)
  assert.equal(await unlink('afd'), 403)
  await setStrongAuth('1 minute')
  assert.deepEqual([await unlink('hub'), await unlink('other'), await unlink('afd')], [404, 404, 200])
  const { rows } = await schema.client.query(`SELECT id FROM "${schema.name}"."account" ORDER BY id`)
  assert.deepEqual(rows.map((row) => row.id), ['hub', 'other'])
})

test('buying through Afdian asks for reauthentication before the first link', async () => {
  const { GET } = await import('../../app/api/afadian/purchase/route.ts')
  const purchase = async () => {
    const response = await inRequest('/api/afadian/purchase', () => GET(new Request(`${ORIGIN}/api/afadian/purchase`)))
    return new URL(response.headers.get('location')!)
  }

  await setStrongAuth(null)
  assert.equal((await purchase()).href, `${ORIGIN}/reauthenticate?next=%2Fapi%2Fafadian%2Fpurchase`)
  await setStrongAuth('1 minute')
  assert.equal((await purchase()).origin, 'https://afdian.com')
})
