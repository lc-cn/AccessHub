import assert from 'node:assert/strict'
import test from 'node:test'
import { getServiceBinding } from './platform-bindings.ts'
import { parsePrivateServices } from './private-services.ts'
import { hasWorkerServiceBinding, listServiceBindings } from './worker-service-bindings.ts'

async function withPrivateServices(value: string | undefined, run: () => unknown) {
  const previous = process.env.PRIVATE_SERVICES
  if (value === undefined) delete process.env.PRIVATE_SERVICES
  else process.env.PRIVATE_SERVICES = value
  try { await run() } finally {
    if (previous === undefined) delete process.env.PRIVATE_SERVICES
    else process.env.PRIVATE_SERVICES = previous
  }
}

test('exposes only declared Worker service bindings to the admin catalog', () => withPrivateServices(undefined, () => {
  assert.deepEqual(listServiceBindings(), [{ binding: 'QQSIGN', service: 'qsign', label: 'QQSign' }])
  assert.equal(hasWorkerServiceBinding('QQSIGN'), true)
  assert.equal(hasWorkerServiceBinding('UNKNOWN'), false)
  assert.equal(hasWorkerServiceBinding(null), false)
}))

test('private services become selectable and route to their configured origin only', () => withPrivateServices('BILLING=http://10.0.0.5:8080, NOTES=https://notes.lan', async () => {
  assert.deepEqual(listServiceBindings().map((item) => item.binding), ['QQSIGN', 'BILLING', 'NOTES'])
  const originalFetch = globalThis.fetch
  const requests: Request[] = []
  globalThis.fetch = async (input, init) => { requests.push(new Request(input, init)); return new Response('ok') }
  try {
    const binding = getServiceBinding('BILLING')!
    await binding.fetch(new Request('https://billing-api.internal/v1/invoices?page=2', { method: 'POST', headers: { authorization: 'Bearer upstream' }, body: 'data' }))
    assert.equal(requests[0].url, 'http://10.0.0.5:8080/v1/invoices?page=2')
    assert.equal(requests[0].headers.get('authorization'), 'Bearer upstream')
    assert.equal(await requests[0].text(), 'data')
    await assert.rejects(() => binding.fetch(new Request('https://evil.example/')), /Invalid BILLING/)
    assert.equal(getServiceBinding('OTHER'), null)
  } finally { globalThis.fetch = originalFetch }
}))

test('invalid private service configuration fails loudly but keeps the admin catalog usable', () => {
  for (const value of ['BILLING', 'billing=http://10.0.0.5', 'BILLING=ftp://10.0.0.5', 'BILLING=http://10.0.0.5/path', 'BILLING=http://u:p@10.0.0.5', 'QQSIGN=http://10.0.0.5', 'PROFILEHUB_EGRESS=http://10.0.0.5', 'A=http://10.0.0.5,A=http://10.0.0.6']) {
    assert.throws(() => parsePrivateServices(value), /PRIVATE_SERVICES/, value)
  }
  return withPrivateServices('broken', () => {
    assert.deepEqual(listServiceBindings().map((item) => item.binding), ['QQSIGN'])
    assert.throws(() => getServiceBinding('BILLING'), /PRIVATE_SERVICES/)
  })
})
