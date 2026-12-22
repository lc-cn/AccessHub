import assert from 'node:assert/strict'
import test from 'node:test'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { emailOTP } from 'better-auth/plugins'
import { codeDeliveryPlugin, deliverVerificationLink, trackCodeDelivery } from './code-delivery-plugin.ts'
import { describeDeliveryError } from './email/delivery-error.ts'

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

test('the logged reason has no address, code or line break', () => {
  const reason = describeDeliveryError(new Error('Message failed: 550-5.1.1 <known@example.com> unknown\r\n550 code 123456 to=other@example.com'))
  assert.equal(reason, 'Message failed: 550-5.1.1 <[address]> unknown 550 code [digits] to=[address]')
  assert.equal(describeDeliveryError(new Error('x'.repeat(500))).length, 200)
  assert.equal(describeDeliveryError('user@example.com'), 'unknown error')
})

test('a failed verification link does not reveal an unverified account', async () => {
  let signedIn = false
  const auth = betterAuth({
    baseURL: 'http://localhost:3000',
    secret: 'code-delivery-test-secret-0123456789',
    logger: { disabled: true },
    database: memoryAdapter({
      user: [{ id: 'u1', name: 'User', email: 'known@example.com', emailVerified: false, createdAt: new Date(), updatedAt: new Date() }],
      session: [], account: [], verification: [],
    }),
    emailVerification: {
      sendVerificationEmail: () => deliverVerificationLink(async () => signedIn, async () => { throw new Error('provider rejected the message') }),
    },
  })
  const send = async (email: string) => {
    const response = await auth.handler(new Request('http://localhost:3000/api/auth/send-verification-email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify({ email }),
    }))
    return { status: response.status, body: await response.text() }
  }

  const unknown = await send('unknown@example.com')
  assert.equal(unknown.status, 200)
  assert.deepEqual(await send('known@example.com'), unknown)

  signedIn = true
  assert.equal((await send('known@example.com')).status, 500)
})
