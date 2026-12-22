import assert from 'node:assert/strict'
import test from 'node:test'
import { passkey } from '@better-auth/passkey'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { twoFactor } from 'better-auth/plugins'
import { RETIRED_ENROLMENT_PATHS, retiredSignInMethodsPlugin } from './retired-sign-in-methods-plugin.ts'

test('retired sign-in methods cannot be added while other links still start', async () => {
  const baseURL = 'http://localhost:3000'
  const provider = { clientId: 'id', clientSecret: 'secret' }
  const auth = betterAuth({
    baseURL,
    secret: 'retired-sign-in-methods-test-0123456789',
    database: memoryAdapter({ user: [], session: [], account: [], verification: [], passkey: [], twoFactor: [] }),
    emailAndPassword: { enabled: true },
    socialProviders: { github: provider, gitlab: provider },
    disabledPaths: RETIRED_ENROLMENT_PATHS,
    plugins: [passkey(), twoFactor({ allowPasswordless: true }), retiredSignInMethodsPlugin()],
  })
  const signUp = await auth.api.signUpEmail({ body: { name: 'User', email: 'user@example.com', password: 'correct-horse-battery' }, asResponse: true })
  const cookie = signUp.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ')
  const call = (path: string, body?: object) => auth.handler(new Request(`${baseURL}/api/auth${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { cookie, origin: baseURL, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  }))

  assert.equal((await call('/passkey/generate-register-options')).status, 404)
  assert.equal((await call('/passkey/verify-registration', { response: {} })).status, 404)
  assert.equal((await call('/two-factor/enable', { method: 'totp', password: 'correct-horse-battery' })).status, 404)
  assert.equal((await call('/link-social', { provider: 'github', callbackURL: '/' })).status, 403)
  assert.equal((await call('/link-social', { provider: 'gitlab', callbackURL: '/' })).status, 200)
  assert.equal((await call('/sign-in/social', { provider: 'github', callbackURL: '/' })).status, 200)
})
