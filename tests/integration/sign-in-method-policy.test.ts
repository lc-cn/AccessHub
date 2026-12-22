import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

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
    GITHUB_CLIENT_ID: 'github',
    GITHUB_CLIENT_SECRET: 'github',
    AFDIAN_OAUTH_CLIENT_ID: 'afdian',
    AFDIAN_OAUTH_CLIENT_SECRET: 'afdian',
  })
  auth = (await import('../../lib/auth.ts')).auth
  await schema.client.query(`INSERT INTO "${schema.name}"."user" (id, name, email, "emailVerified", "twoFactorEnabled") VALUES ('u1', 'User', 'u1@example.test', true, true)`)
  await schema.client.query(`INSERT INTO "${schema.name}"."session" (id, token, "userId", "expiresAt") VALUES ('s1', 'token-1', 'u1', now() + interval '1 day')`)
  const context = await auth.$context
  const { createHmac } = await import('node:crypto')
  const signature = createHmac('sha256', context.secret).update('token-1').digest('base64')
  cookie = `${context.authCookies.sessionToken.name}=${encodeURIComponent(`token-1.${signature}`)}`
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
const link = (provider: string) => call('/link-social', { provider, callbackURL: '/account/connections', disableRedirect: true })

test('a signed-in session cannot enrol a factor or read its secrets', async () => {
  await setStrongAuth('1 minute')
  for (const path of ['/two-factor/enable', '/two-factor/get-totp-uri', '/two-factor/generate-backup-codes', '/passkey/verify-registration']) {
    assert.equal((await call(path)).status, 404, path)
  }
  for (const path of ['/two-factor/send-otp', '/two-factor/verify-otp', '/two-factor/verify-totp']) {
    const result = await call(path, { code: '123456' })
    assert.deepEqual([result.status, result.body?.code], [403, 'SIGN_IN_METHOD_RETIRED'], path)
  }
})

test('the second step of a sign-in still reaches its endpoint', async () => {
  for (const path of ['/two-factor/verify-otp', '/two-factor/verify-totp']) {
    const result = await call(path, { code: '123456' }, {})
    assert.deepEqual([result.status, result.body?.code], [401, 'INVALID_TWO_FACTOR_COOKIE'], path)
  }
})

test('changing sign-in methods needs a recent strong authentication', async () => {
  for (const age of [null, '16 minutes']) {
    await setStrongAuth(age)
    for (const result of [await link('afdian'), await call('/passkey/delete-passkey', { id: 'missing' }), await call('/two-factor/disable')]) {
      assert.deepEqual([result.status, result.body?.code], [403, 'strong_authentication_required'])
      // The pages recognise the reauthentication case by this word.
      assert.match(result.body?.message ?? '', /近期/)
    }
  }
  const { rows } = await schema.client.query(`SELECT "twoFactorEnabled" FROM "${schema.name}"."user"`)
  assert.equal(rows[0].twoFactorEnabled, true)

  await setStrongAuth('1 minute')
  const linked = await link('afdian')
  assert.equal(linked.status, 200, JSON.stringify(linked.body))
  assert.equal((await link('github')).body?.code, 'SIGN_IN_METHOD_RETIRED')
  assert.equal((await call('/two-factor/disable')).status, 200)
})
