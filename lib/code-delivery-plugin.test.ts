import assert from 'node:assert/strict'
import test from 'node:test'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { emailOTP } from 'better-auth/plugins'
import { codeDeliveryPlugin, trackCodeDelivery } from './code-delivery-plugin.ts'

test('a code that could not be delivered is not reported as sent', async () => {
  let failing = true
  const auth = betterAuth({
    baseURL: 'http://localhost:3000',
    secret: 'code-delivery-test-secret-0123456789',
    logger: { disabled: true },
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    plugins: [
      emailOTP({
        sendVerificationOTP: (data, ctx) => trackCodeDelivery(data.type === 'sign-in' ? ctx?.request : undefined, async () => {
          if (failing) throw new Error('provider rejected the message')
        }),
      }),
      codeDeliveryPlugin(),
    ],
  })
  const send = (type: string) => auth.handler(new Request('http://localhost:3000/api/auth/email-otp/send-verification-otp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
    body: JSON.stringify({ email: 'user@example.com', type }),
  }))

  const failed = await send('sign-in')
  assert.equal(failed.status, 502)
  const body = await failed.json()
  assert.equal(body.code, 'CODE_DELIVERY_FAILED')
  assert.doesNotMatch(JSON.stringify(body), /provider rejected/)
  // Whether this address has an account must not show.
  assert.equal((await send('forget-password')).status, 200)

  failing = false
  assert.equal((await send('sign-in')).status, 200)
})
