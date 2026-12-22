import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { AUTH_IP_ADDRESS_HEADERS, AUTH_RATE_LIMIT } from './account/auth-policy.ts'
import { getFreshSessionMaxAgeSeconds } from './account/fresh-session.ts'

describe('account auth policy', () => {
  const originalEnv = { ...process.env }

  afterEach(() => { process.env = { ...originalEnv } })

  it('reads how long a sign-in counts as recent, 15 minutes by default', () => {
    delete process.env.FRESH_SESSION_MAX_AGE_MINUTES
    assert.equal(getFreshSessionMaxAgeSeconds(), 900)
    process.env.FRESH_SESSION_MAX_AGE_MINUTES = '30'
    assert.equal(getFreshSessionMaxAgeSeconds(), 1800)
    process.env.FRESH_SESSION_MAX_AGE_MINUTES = '-1'
    assert.throws(getFreshSessionMaxAgeSeconds, /必须是大于 0 的整数/)
  })

  it('rate limits starting a sign-in or a link', () => {
    assert.deepEqual(Object.keys(AUTH_RATE_LIMIT.customRules).sort(), ['/link-social', '/sign-in/social'])
  })

  it('trusts Cloudflare client IP headers for per-client rate limiting', () => {
    assert.deepEqual(AUTH_IP_ADDRESS_HEADERS, ['cf-connecting-ip'])
  })
})
