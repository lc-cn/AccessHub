import assert from 'node:assert/strict'
import test from 'node:test'
import { forwardsIdentity } from './gateway-identity.ts'
import { gatewayResponseHeaders, privateCacheControl } from './gateway-response.ts'

test('upstream content cannot run on or set state for the AccessHub origin', () => {
  const headers = gatewayResponseHeaders(new Headers({ 'content-type': 'text/html', 'set-cookie': 'a=b', 'content-security-policy': 'default-src *', 'retry-after': '3', 'content-disposition': 'attachment; filename=a.csv', 'x-request-id': 'upstream' }), 'request-1')
  assert.match(headers.get('content-security-policy')!, /^sandbox;/)
  assert.equal(headers.get('x-content-type-options'), 'nosniff')
  assert.equal(headers.get('set-cookie'), null)
  assert.equal(headers.get('x-request-id'), 'request-1')
  assert.equal(headers.get('retry-after'), '3')
  assert.equal(headers.get('content-disposition'), 'attachment; filename=a.csv')
})

test('gateway responses are never cached by shared caches', () => {
  assert.equal(privateCacheControl(null), 'private, no-store')
  assert.equal(privateCacheControl('public'), 'private, no-store')
  assert.equal(privateCacheControl('public, max-age=60, s-maxage=600'), 'private, max-age=60')
  assert.equal(privateCacheControl('no-store'), 'private, no-store')
})

test('identity is forwarded only to explicitly listed services', () => {
  assert.equal(forwardsIdentity('billing', undefined), false)
  assert.equal(forwardsIdentity('billing', 'notes, Billing'), true)
  assert.equal(forwardsIdentity('bill', 'billing'), false)
})
