import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareUpstreamRequest } from './api-gateway-request.ts'
import { sealServiceAuth, type ServiceParameter } from './api-services.ts'

const parameters: ServiceParameter[] = [
  { name: 'id', location: 'path', dataType: 'string', required: true, description: '' },
  { name: 'page', location: 'query', dataType: 'number', required: false, description: '' },
  { name: 'prompt', location: 'body', dataType: 'string', required: true, description: '' },
]

test('prepares only configured parameters for the upstream request', async () => {
  const request = new Request('https://access.example/api/gateway/demo/chat?id=user-1&page=2&ignored=secret', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'hello', ignored: 'secret' }) })
  const result = await prepareUpstreamRequest(request, 'https://upstream.example/v1', '/users/{id}/chat', parameters, 'none', null)
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.url.toString(), 'https://upstream.example/v1/users/user-1/chat?page=2')
  assert.equal(result.body, JSON.stringify({ prompt: 'hello' }))
})

test('does not let user parameters override service authentication', async () => {
  const original = process.env.SERVICE_CREDENTIALS_KEY
  process.env.SERVICE_CREDENTIALS_KEY = 'test-only-service-credential-key-32-bytes'
  try {
    const encrypted = sealServiceAuth({ token: 'upstream-secret' })
    const request = new Request('https://access.example/api/gateway/demo/chat', { headers: { authorization: 'Bearer attacker' } })
    const result = await prepareUpstreamRequest(request, 'https://upstream.example', '/chat', [{ name: 'authorization', location: 'header', dataType: 'string', required: true, description: '' }], 'bearer', encrypted)
    assert.deepEqual(result, { ok: false, error: 'Header authorization 由网关保留', status: 400, code: 'invalid_request' })
  } finally {
    if (original == null) delete process.env.SERVICE_CREDENTIALS_KEY
    else process.env.SERVICE_CREDENTIALS_KEY = original
  }
})

test('does not forward a gateway API key to an unauthenticated upstream', async () => {
  const request = new Request('https://access.example/api/gateway/demo/chat', { headers: { authorization: 'Bearer ahk_user-secret' } })
  const result = await prepareUpstreamRequest(request, 'https://upstream.example', '/chat', [{ name: 'authorization', location: 'header', dataType: 'string', required: true, description: '' }], 'none', null)
  assert.deepEqual(result, { ok: false, error: 'Header authorization 由网关保留', status: 400, code: 'invalid_request' })
})

test('never forwards the gateway key query parameter upstream', async () => {
  const request = new Request('https://access.example/api/gateway/demo/chat?key=ahk_user-secret')
  const result = await prepareUpstreamRequest(request, 'https://upstream.example', '/chat', [{ name: 'key', location: 'query', dataType: 'string', required: false, description: '' }], 'none', null)
  assert.deepEqual(result, { ok: false, error: '参数 key 由网关保留', status: 400, code: 'invalid_request' })
})

test('does not let request query parameters override service query authentication', async () => {
  const original = process.env.SERVICE_CREDENTIALS_KEY
  process.env.SERVICE_CREDENTIALS_KEY = 'test-only-service-credential-key-32-bytes'
  try {
    const encrypted = sealServiceAuth({ query: 'api_key', value: 'upstream-secret' })
    const request = new Request('https://access.example/api/gateway/demo/chat?api_key=attacker')
    const result = await prepareUpstreamRequest(request, 'https://upstream.example', '/chat', [{ name: 'api_key', location: 'query', dataType: 'string', required: true, description: '' }], 'query', encrypted)
    assert.deepEqual(result, { ok: false, error: 'Query 参数 api_key 由网关保留', status: 400, code: 'invalid_request' })
  } finally {
    if (original == null) delete process.env.SERVICE_CREDENTIALS_KEY
    else process.env.SERVICE_CREDENTIALS_KEY = original
  }
})

test('rejects a missing required parameter before reserving usage', async () => {
  const request = new Request('https://access.example/api/gateway/demo/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  const result = await prepareUpstreamRequest(request, 'https://upstream.example', '/users/{id}/chat', parameters, 'none', null)
  assert.deepEqual(result, { ok: false, error: '缺少必填参数：id', status: 400, code: 'invalid_request' })
})

test('GET on a multi-method API ignores Body parameters required by POST', async () => {
  const request = new Request('https://access.example/api/gateway/demo/chat?id=user-1', { method: 'GET' })
  const result = await prepareUpstreamRequest(request, 'https://upstream.example', '/users/{id}/chat', parameters, 'none', null)
  assert.equal(result.ok, true)
  if (result.ok) {
    assert.equal(result.url.toString(), 'https://upstream.example/users/user-1/chat')
    assert.equal(result.body, undefined)
  }
})

test('configured Accept overrides the caller header on upstream requests', async () => {
  const request = new Request('https://gateway.example/api/gateway/test/chat', { headers: { accept: 'text/plain' } })
  const result = await prepareUpstreamRequest(request, 'https://upstream.example', '/chat', [], 'none', null, 'application/json')
  assert.equal(result.ok, true)
  if (result.ok) assert.equal(result.headers.get('accept'), 'application/json')
})

const pathParameter = (name: string): ServiceParameter => ({ name, location: 'path', dataType: 'string', required: true, description: '' })
const prepareGet = (query: string, path: string, names: string[]) => prepareUpstreamRequest(new Request(`https://access.example/api/gateway/demo/item?${query}`), 'https://upstream.example/v1', path, names.map(pathParameter), 'none', null)

test('path parameters stay inside the configured upstream path', async () => {
  for (const [query, path, names] of [
    ['id=..', '/users/{id}/profile', ['id']],
    ['id=.', '/users/{id}/profile', ['id']],
    ['a=x&b=..', '/users/{a}/{b}', ['a', 'b']],
    ['id=.', '/users/{id}./profile', ['id']],
    ['id=.', '/users/.{id}', ['id']],
  ] as const) {
    const result = await prepareGet(query, path, [...names])
    assert.equal(result.ok, false, `${path}?${query}`)
    if (!result.ok) assert.equal(result.status, 400)
  }
})

test('ordinary path values with dots, slashes and replacement patterns are encoded literally', async () => {
  for (const [value, expected] of [['v1.2', 'v1.2'], ['...', '...'], ['a/../b', 'a%2F..%2Fb'], ['%2e%2e', '%252e%252e'], ['$&', '%24%26']]) {
    const result = await prepareGet(`id=${encodeURIComponent(value)}`, '/files/{id}/raw', ['id'])
    assert.equal(result.ok, true)
    if (result.ok) assert.equal(result.url.pathname, `/v1/files/${expected}/raw`)
  }
})

test('a path parameter cannot pick up the caller API key', async () => {
  const result = await prepareGet('key=ahk_user-secret', '/items/{key}', ['key'])
  assert.equal(result.ok, false)
})

test('callers cannot supply gateway identity or tracing headers', async () => {
  for (const name of ['X-AccessHub-User-Id', 'x-accesshub-subject', 'X-Request-Id']) {
    const request = new Request('https://access.example/api/gateway/demo/chat', { headers: { [name]: 'forged' } })
    const undeclared = await prepareUpstreamRequest(request, 'https://upstream.example', '/chat', [], 'none', null)
    assert.equal(undeclared.ok && undeclared.headers.has(name), false)
    const declared = await prepareUpstreamRequest(request, 'https://upstream.example', '/chat', [{ name, location: 'header', dataType: 'string', required: false, description: '' }], 'none', null)
    assert.equal(declared.ok, false)
  }
})

test('limits the request body with or without a declared length', async () => {
  const send = (init: RequestInit & { duplex?: 'half' }, limit = 8) => prepareUpstreamRequest(new Request('https://access.example/api/gateway/demo/chat', { method: 'POST', ...init }), 'https://upstream.example', '/chat', [], 'none', null, '', limit)
  const stream = () => new ReadableStream({ start(controller) { for (let i = 0; i < 3; i += 1) controller.enqueue(new Uint8Array(4)); controller.close() } })
  for (const init of [{ body: '123456789' }, { body: '1', headers: { 'content-length': '9' } }, { body: stream(), duplex: 'half' as const }]) {
    const result = await send(init)
    assert.equal(result.ok, false)
    if (!result.ok) assert.deepEqual([result.status, result.code], [413, 'request_too_large'])
  }
  const accepted = await send({ body: stream(), duplex: 'half' }, 12)
  assert.equal(accepted.ok && (accepted.body as ArrayBuffer).byteLength, 12)
})

test('reports a broken service configuration as a server error without details', async () => {
  const result = await prepareUpstreamRequest(new Request('https://access.example/api/gateway/demo/chat'), 'https://upstream.example', '/chat', [], 'bearer', null)
  assert.deepEqual(result, { ok: false, error: '服务配置异常，请联系管理员', status: 503, code: 'service_misconfigured' })
})
