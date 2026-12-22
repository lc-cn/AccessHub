import assert from 'node:assert/strict'
import test from 'node:test'
import { buildMailjetPayload, parseMailAddress, selectTransport, sendViaMailjet, sendViaResend } from './transport.cloudflare.ts'
import type { EmailMessage } from './index.ts'
import type { SmtpConfig } from './config.ts'

const config: SmtpConfig = {
  host: 'in-v3.mailjet.com',
  port: 465,
  secure: true,
  user: 'api-key',
  pass: 'secret-key',
  from: 'AccessHub <hello@l2cl.link>',
}
const message: EmailMessage = {
  to: 'user@example.com',
  subject: '测试邮件',
  text: '纯文本',
  html: '<p>HTML</p>',
}

test('builds a Mailjet v3.1 payload from the existing email configuration', () => {
  assert.deepEqual(parseMailAddress('AccessHub <hello@l2cl.link>'), { Email: 'hello@l2cl.link', Name: 'AccessHub' })
  assert.deepEqual(buildMailjetPayload(message, config), {
    Messages: [{
      From: { Email: 'hello@l2cl.link', Name: 'AccessHub' },
      To: [{ Email: 'user@example.com' }],
      Subject: '测试邮件',
      TextPart: '纯文本',
      HTMLPart: '<p>HTML</p>',
    }],
  })
})

test('accepts only a successful Mailjet message result', async () => {
  let authorization = ''
  const fetcher: typeof fetch = async (_input, init) => {
    authorization = new Headers(init?.headers).get('authorization') || ''
    return Response.json({ Messages: [{ Status: 'success' }] })
  }
  await sendViaMailjet(message, config, fetcher)
  assert.match(authorization, /^Basic /)

  await assert.rejects(
    () => sendViaMailjet(message, config, async () => Response.json({ Messages: [{ Status: 'error', Errors: [{ ErrorCode: 'send-0008' }] }] })),
    /send-0008/,
  )
})

test('sends through Resend with the API key from SMTP_PASS', async () => {
  let request: Request | undefined
  await sendViaResend(message, { ...config, host: 'smtp.resend.com', user: 'resend', pass: 're_test' }, async (input, init) => {
    request = new Request(input, init)
    return Response.json({ id: 'email-1' })
  })
  assert.equal(request?.url, 'https://api.resend.com/emails')
  assert.equal(request?.headers.get('authorization'), 'Bearer re_test')
  assert.ok(request?.headers.get('user-agent'))
  assert.deepEqual(await request?.json(), {
    from: 'AccessHub <hello@l2cl.link>',
    to: ['user@example.com'],
    subject: '测试邮件',
    html: '<p>HTML</p>',
    text: '纯文本',
  })
})

test('reports why Resend refused a message', async () => {
  await assert.rejects(
    () => sendViaResend(message, config, async () => Response.json({ statusCode: 403, name: 'validation_error', message: 'domain is not verified' }, { status: 403 })),
    /domain is not verified/,
  )
  await assert.rejects(
    () => sendViaResend(message, config, async () => Response.json({ message: 'user@example.com is\nsuppressed' }, { status: 422 })),
    /：\[address\] is suppressed$/,
  )
  await assert.rejects(() => sendViaResend(message, config, async () => new Response('error code: 1010', { status: 403 })), /HTTP 403/)
  await assert.rejects(() => sendViaResend(message, config, async () => Response.json({})), /HTTP 200/)
})

test('SMTP_HOST selects the provider on Cloudflare', () => {
  assert.equal(selectTransport('smtp.resend.com'), sendViaResend)
  assert.equal(selectTransport('in-v3.mailjet.com'), sendViaMailjet)
  for (const host of ['smtp.example.com', 'notresend.com', 'resend.com.example.com']) assert.throws(() => selectTransport(host), /Resend/)
})

test('a malformed Resend key is refused without being quoted', async () => {
  const fetcher: typeof fetch = async (input, init) => { new Request(input, init); return Response.json({ id: 'email-1' }) }
  for (const pass of ['re_first\nre_second', 're_first re_second', 're_密钥']) {
    await assert.rejects(() => sendViaResend(message, { ...config, pass }, fetcher), (error: Error) => /SMTP_PASS/.test(error.message) && !error.message.includes('re_'))
  }
  await sendViaResend(message, { ...config, pass: 're_first\n' }, fetcher)
})
