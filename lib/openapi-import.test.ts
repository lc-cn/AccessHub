import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareUpstreamRequest } from './api-gateway-request.ts'
import { convertOpenApiDocument, MAX_OPENAPI_DOCUMENT_BYTES, MAX_OPENAPI_OPERATIONS, parseOpenApiImportRequest, type OpenApiImportOptions } from './openapi-import.ts'

const defaults: OpenApiImportOptions = { usageUnits: 1, timeoutMs: 30000 }
const text = { type: 'string' }

function convert(paths: unknown, extra: Record<string, unknown> = {}, options: Partial<OpenApiImportOptions> = {}) {
  const result = convertOpenApiDocument(JSON.stringify({ openapi: '3.0.3', info: { title: 'Demo' }, paths, ...extra }), { ...defaults, ...options })
  assert.equal(result.ok, true, result.ok ? '' : result.error)
  if (!result.ok) throw new Error()
  return result.value
}
/** Converts one POST /x operation and returns its only entry. */
function convertOne(operation: unknown, extra: Record<string, unknown> = {}, options: Partial<OpenApiImportOptions> = {}) {
  const result = convert({ '/x': { post: operation } }, extra, options)
  assert.deepEqual(result.skipped, [])
  assert.equal(result.entries.length, 1)
  return result.entries[0]
}
const withBody = (schema: unknown, extra: Record<string, unknown> = {}) => ({ requestBody: { required: true, content: { 'application/json': { schema } }, ...extra } })
const failure = (source: string) => { const result = convertOpenApiDocument(source, defaults); assert.equal(result.ok, false); return result.ok ? '' : result.error }

test('maps an operation to a disabled API with path-level parameters overridden by the operation', () => {
  const result = convert({ '/users/{id}': {
    parameters: [{ name: 'id', in: 'path', required: true, schema: text, description: '用户 ID' }, { name: 'page', in: 'query', schema: text }, { name: 'X-Trace', in: 'header', schema: text }],
    get: { operationId: 'getUser', summary: '读取用户', description: '详情', parameters: [{ name: 'page', in: 'query', required: true, schema: { type: 'integer' }, description: '页码' }] },
  } }, {}, { usageUnits: 3, timeoutMs: 5000 })
  assert.deepEqual(result.skipped, [])
  assert.deepEqual(result.entries, [{ warnings: [], api: {
    code: 'get-user', name: '读取用户', description: '详情', path: '/users/{id}', method: 'GET', methods: ['GET'], accept: '', requestBodyExample: '', usageUnits: 3, chargeOn: '2xx', timeoutMs: 5000, enabled: false,
    parameters: [
      { name: 'id', location: 'path', dataType: 'string', required: true, description: '用户 ID' },
      { name: 'page', location: 'query', dataType: 'number', required: true, description: '页码' },
      { name: 'X-Trace', location: 'header', dataType: 'string', required: false, description: '' },
    ],
  } }])
})

test('creates one entry per method and enables only when asked', () => {
  const result = convert({ '/x': { get: {}, post: {}, put: {}, patch: {}, delete: {} } }, {}, { enabled: true })
  assert.deepEqual(result.entries.map(({ api }) => [api.code, api.method, api.name, api.enabled]), ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((method) => [`${method.toLowerCase()}-x`, method, `${method} /x`, true]))
})

test('reports unsupported methods, unknown keys and malformed operations as skipped', () => {
  const result = convert({ '/x': { head: { operationId: 'probe' }, options: {}, query: {}, get: null, 'x-internal': {} }, '/y': 'bad' })
  assert.deepEqual(result.entries, [])
  assert.deepEqual(result.skipped.map((item) => [item.method, item.path, item.operationId]).sort(), [['*', '/y', ''], ['GET', '/x', ''], ['HEAD', '/x', 'probe'], ['OPTIONS', '/x', ''], ['QUERY', '/x', '']])
  assert.ok(result.skipped.every((item) => item.reason))
})

test('normalises codes and resolves collisions independently of document order', () => {
  const operations: [string, unknown][] = [['/b', { get: { operationId: 'List Users!' } }], ['/a', { get: { operationId: 'listUsers' } }], ['/c', { get: { operationId: 'list_users' } }], ['/中文', { get: { operationId: '查询' } }], ['/', { get: {} }]]
  const codes = (list: typeof operations) => Object.fromEntries(convert(Object.fromEntries(list)).entries.map(({ api }) => [api.path, api.code]))
  const forward = codes(operations)
  assert.deepEqual(codes([...operations].reverse()), forward)
  assert.equal(forward['/a'], 'list-users')
  assert.match(forward['/b'], /^list-users-[0-9a-f]{8}$/)
  assert.equal(forward['/c'], 'list_users')
  assert.equal(new Set(Object.values(forward)).size, 5)
  for (const code of Object.values(forward)) assert.match(code, /^[a-z0-9][a-z0-9_-]{1,63}$/)
})

test('keeps long operation ids distinct within the code length limit', () => {
  const prefix = 'a'.repeat(100)
  const codes = convert({ '/a': { get: { operationId: `${prefix}one` } }, '/b': { get: { operationId: `${prefix}two` } } }).entries.map(({ api }) => api.code)
  assert.equal(new Set(codes).size, 2)
  assert.ok(codes.every((code) => code.length <= 64))
})

test('expands JSON object bodies, including allOf, nullable unions and required flags', () => {
  const entry = convertOne(withBody({ allOf: [
    { $ref: '#/components/schemas/Base' },
    { type: 'object', required: ['count'], properties: { count: { type: 'integer' }, tags: { type: 'array', items: text }, meta: { type: 'object' } } },
  ] }), { openapi: '3.1.0', components: { schemas: { Base: { type: 'object', required: ['name'], properties: { name: { type: 'string', description: '名称' }, note: { anyOf: [text, { type: 'null' }] }, on: { type: ['boolean', 'null'] } } } } } })
  assert.deepEqual(entry.warnings, [])
  assert.deepEqual(entry.api.parameters, [
    { name: 'name', location: 'body', dataType: 'string', required: true, description: '名称' },
    { name: 'note', location: 'body', dataType: 'string', required: false, description: '' },
    { name: 'on', location: 'body', dataType: 'boolean', required: false, description: '' },
    { name: 'count', location: 'body', dataType: 'number', required: true, description: '' },
    { name: 'tags', location: 'body', dataType: 'json', required: false, description: '' },
    { name: 'meta', location: 'body', dataType: 'json', required: false, description: '' },
  ])
})

test('passes the raw body through with a warning whenever fields cannot describe it', () => {
  const object = (properties: unknown, extra = {}) => ({ type: 'object', properties, ...extra })
  const cases: Record<string, unknown> = {
    multipart: { requestBody: { content: { 'multipart/form-data': { schema: object({ file: text }) } } } },
    'vendor json': { requestBody: { content: { 'application/vnd.api+json': { schema: object({ a: text }) } } } },
    'no content': { requestBody: {} },
    array: withBody({ type: 'array', items: text }),
    'no schema': withBody(undefined),
    'one of objects': withBody({ oneOf: [object({ a: text }), object({ b: text })] }),
    empty: withBody({ type: 'object' }),
    open: withBody(object({ a: text }, { additionalProperties: true })),
    'unsupported name': withBody(object({ 'user[name]': text })),
    'case-only names': withBody(object({ id: text, ID: text })),
    union: withBody(object({ stop: { oneOf: [text, { type: 'array', items: text }] } })),
    untyped: withBody(object({ any: {} })),
    'required nullable': withBody(object({ a: { type: 'string', nullable: true } }, { required: ['a'] })),
    'undefined required': withBody(object({ a: text }, { required: ['b'] })),
    'too many': withBody(object(Object.fromEntries(Array.from({ length: 101 }, (_, index) => [`f${index}`, text])))),
  }
  for (const [name, operation] of Object.entries(cases)) {
    const entry = convertOne(operation)
    assert.deepEqual(entry.api.parameters, [], name)
    assert.ok(entry.warnings.some((warning) => warning.includes('原样转发')), name)
  }
})

test('warns about optional bodies, alternative media types and read-only fields', () => {
  const entry = convertOne({ requestBody: { content: { 'application/json; charset=utf-8': { schema: { type: 'object', required: ['id'], properties: { id: { type: 'string', readOnly: true }, name: text } } }, 'application/xml': {} } } })
  assert.deepEqual(entry.api.parameters.map((item) => item.name), ['name'])
  assert.equal(entry.warnings.length, 3)
  for (const fragment of ['id 为只读', '仅接受 application/json', '请求体为可选']) assert.ok(entry.warnings.some((warning) => warning.includes(fragment)), fragment)
})

test('ignores an optional GET body and skips a required one', () => {
  const body = { content: { 'application/json': { schema: { type: 'object', properties: { a: text } } } } }
  const result = convert({ '/a': { get: { requestBody: body } }, '/b': { get: { requestBody: { ...body, required: true } } } })
  assert.deepEqual(result.entries.map(({ api, warnings }) => [api.path, api.parameters.length, warnings.length]), [['/a', 0, 1]])
  assert.match(result.skipped[0].reason, /GET 请求体/)
})

test('imports JSON body examples and drops oversized ones with a warning', () => {
  const content = (value: unknown) => ({ requestBody: { required: true, content: { 'application/json': value } } })
  const schema = { type: 'object', properties: { a: text } }
  assert.deepEqual(JSON.parse(convertOne(content({ schema, example: { a: 'x' } })).api.requestBodyExample), { a: 'x' })
  assert.deepEqual(JSON.parse(convertOne(content({ schema, examples: { one: { $ref: '#/components/examples/One' } } }), { components: { examples: { One: { value: { a: 'y' } } } } }).api.requestBodyExample), { a: 'y' })
  const large = convertOne(content({ schema, example: { a: 'x'.repeat(20001) } }))
  assert.equal(large.api.requestBodyExample, '')
  assert.ok(large.warnings.some((warning) => warning.includes('示例')))
})

test('leaves out cookies, reserved headers and service credentials with a warning each', () => {
  const names = ['Authorization', 'Host', 'Cookie', 'Content-Type', 'Accept', 'Content-Length', 'X-AccessHub-User', 'X-Api-Key']
  const entry = convertOne({ parameters: [...names.map((name) => ({ name, in: 'header', required: true, schema: text })), { name: 'sid', in: 'cookie', schema: text }, { name: 'token', in: 'query', required: true, schema: text }, { name: 'X-Ok', in: 'header', schema: text }] }, {}, { authHeader: 'x-api-key', authQuery: 'token' })
  assert.deepEqual(entry.api.parameters.map((item) => item.name), ['X-Ok'])
  assert.equal(entry.warnings.length, names.length + 2)
})

test('drops optional parameters the gateway cannot carry and skips operations that require them', () => {
  const unsupported = [{ name: 'key', in: 'query', schema: text }, { name: '$filter', in: 'query', schema: text }, { name: 'filter', in: 'query', style: 'deepObject', schema: { type: 'object' } }, { name: 'id', in: 'query', schema: text }]
  for (const parameter of unsupported) {
    const result = convert({ '/a/{id}': { parameters: [{ name: 'id', in: 'path', required: true, schema: text }], get: { parameters: [parameter] }, delete: { parameters: [{ ...parameter, required: true }] } } })
    assert.deepEqual(result.entries.map(({ api, warnings }) => [api.method, api.parameters.map((item) => item.location), warnings.length]), [['GET', ['path'], 1]], parameter.name)
    assert.equal(result.skipped[0].method, 'DELETE')
    assert.ok(result.skipped[0].reason.includes(parameter.name))
  }
})

test('treats serialised arrays, unions and untyped query values as text', () => {
  const array = { type: 'array', items: text }
  const entry = convertOne({ parameters: [{ name: 'many', in: 'query', schema: array }, { name: 'csv', in: 'query', explode: false, schema: array }, { name: 'union', in: 'query', schema: { oneOf: [text, { type: 'number' }] } }, { name: 'untyped', in: 'query' }, { name: 'json', in: 'query', content: { 'application/json': {} } }] })
  assert.deepEqual(entry.api.parameters.map((item) => item.dataType), ['string', 'string', 'string', 'string', 'json'])
  assert.ok(entry.warnings.some((warning) => warning.includes('many') && warning.includes('第一个值')))
  assert.equal(entry.warnings.length, 3)
})

test('adds undeclared path parameters and ignores ones without a placeholder', () => {
  const entry = convert({ '/a/{id}': { get: { parameters: [{ name: 'other', in: 'path', required: true, schema: text }] } } }).entries[0]
  assert.deepEqual(entry.api.parameters, [{ name: 'id', location: 'path', dataType: 'string', required: true, description: '' }])
  assert.equal(entry.warnings.length, 2)
})

test('skips paths the gateway would rewrite incorrectly', () => {
  for (const path of ['relative', '//host/x', '/a?b=1', '/a#b', '/a\\b', '/a b', '/../a', '/a/%2E%2e/b', '/m/{model}:generate', '/a/{user id}', '/a/{id}/b/{id}', '/a/{', '/cache/{key}']) {
    const result = convert({ [path]: { get: {} } })
    assert.deepEqual([result.entries.length, result.skipped.length], [0, 1], path)
  }
})

test('resolves escaped local references for path items, parameters and bodies', () => {
  const result = convert({ '/x': { $ref: '#/components/pathItems/a~1b' } }, { components: {
    pathItems: { 'a/b': { post: { parameters: [{ $ref: '#/components/parameters/Page' }], requestBody: { $ref: '#/components/requestBodies/Body' } } } },
    parameters: { Page: { name: 'page', in: 'query', schema: { $ref: '#/components/schemas/Count' } } },
    requestBodies: { Body: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Node' } } } } },
    schemas: { Count: { type: 'integer' }, Node: { type: 'object', properties: { child: { $ref: '#/components/schemas/Node' } } } },
  } })
  assert.deepEqual(result.skipped, [])
  assert.deepEqual(result.entries[0].api.parameters.map((item) => [item.name, item.dataType]), [['page', 'number'], ['child', 'json']])
})

test('skips only the operations with circular, missing, external or inherited references', () => {
  const schemas: Record<string, unknown> = { Loop: { $ref: '#/components/schemas/Loop' }, Self: { allOf: [{ $ref: '#/components/schemas/Self' }] } }
  // Each level doubles the work, which a depth limit alone would not contain.
  for (let index = 0; index < 20; index += 1) schemas[`B${index}`] = { allOf: [{ $ref: `#/components/schemas/B${index + 1}` }, { $ref: `#/components/schemas/B${index + 1}` }] }
  schemas.B20 = { type: 'object', properties: { a: text } }
  const refs = ['#/components/schemas/Loop', '#/components/schemas/Self', '#/components/schemas/B0', '#/components/schemas/None', '#/components/constructor', '#/%E0%A4%A', 'https://example.com/schema.json', 'other.json#/A']
  const result = convert({ ...Object.fromEntries(refs.map(($ref, index) => [`/r${index}`, { post: withBody({ $ref }) }])), '/ok': { get: {} } }, { components: { schemas } })
  assert.deepEqual(result.entries.map(({ api }) => api.path), ['/ok'])
  assert.equal(result.skipped.length, refs.length)
  assert.ok(result.skipped[6].reason.includes('外部 $ref'))
})

test('applies constraints beside a $ref only in OpenAPI 3.1', () => {
  const extra = { components: { schemas: { Base: { type: 'object', properties: { a: text } } } } }
  const operation = withBody({ $ref: '#/components/schemas/Base', required: ['a'] })
  assert.equal(convertOne(operation, extra).api.parameters[0].required, false)
  assert.equal(convertOne(operation, { ...extra, openapi: '3.1.1' }).api.parameters[0].required, true)
})

test('warns about document features that are not imported', () => {
  const result = convert({ '/x': { post: { deprecated: true, servers: [{ url: 'https://other.example' }], callbacks: {} } } }, { servers: [{ url: 'https://api.example/v1' }], security: [], webhooks: { event: {} } })
  assert.deepEqual(result.document, { version: '3.0.3', title: 'Demo', servers: ['https://api.example/v1'] })
  assert.equal(result.warnings.length, 3)
  assert.equal(result.entries[0].warnings.length, 3)
})

test('rejects unreadable, unsupported and oversized documents with a specific message', () => {
  assert.match(failure('openapi: 3.0.0\npaths: {}'), /YAML/)
  assert.match(failure('{"openapi":'), /不是有效的 JSON/)
  assert.match(failure('[]'), /JSON 对象/)
  assert.match(failure('{"swagger":"2.0"}'), /Swagger 2\.0/)
  assert.match(failure('{"openapi":"3.2.0"}'), /3\.0 或 3\.1/)
  assert.match(failure('{"openapi":"3.0.0","paths":[]}'), /paths/)
  assert.match(failure(`"${'中'.repeat(MAX_OPENAPI_DOCUMENT_BYTES / 3 + 1)}"`), /2 MB/)
  const paths = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`/p${index}`, { get: {} }]))
  assert.equal(convert(paths(MAX_OPENAPI_OPERATIONS)).entries.length, MAX_OPENAPI_OPERATIONS)
  assert.match(failure(JSON.stringify({ openapi: '3.0.0', paths: paths(MAX_OPENAPI_OPERATIONS + 1) })), /200/)
})

test('truncates long text with warnings and never emits text PostgreSQL rejects', () => {
  const entry = convertOne({ summary: `${'n'.repeat(119)}😀`, description: 'a\u0000b', parameters: [{ name: 'q', in: 'query', schema: text, description: `${'d'.repeat(999)}😀` }] })
  assert.equal(entry.api.name.length, 120)
  assert.equal(entry.api.description, 'ab')
  assert.equal(entry.api.parameters[0].description.length, 1000)
  assert.ok(entry.api.name.isWellFormed() && entry.api.parameters[0].description.isWellFormed())
  assert.equal(entry.warnings.length, 2)
})

test('accepts a byte order mark and an empty document', () => {
  const result = convertOpenApiDocument('\uFEFF{"openapi":"3.1.0"}', defaults)
  assert.deepEqual(result.ok && [result.value.entries, result.value.skipped], [[], []])
})

test('imported entries work with the gateway request builder', async () => {
  const { entries } = convert({ '/users/{id}/notes': { post: { parameters: [{ name: 'id', in: 'path', required: true, schema: text }, { name: 'page', in: 'query', schema: { type: 'integer' } }], ...withBody({ type: 'object', required: ['text'], properties: { text, tags: { type: 'array' } } }) } } })
  const { api } = entries[0]
  const request = new Request('https://hub.example/api/gateway/demo/x?id=u1&page=2', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'hi', tags: [1] }) })
  const prepared = await prepareUpstreamRequest(request, 'https://up.example/v1', api.path, api.parameters, 'none', null)
  assert.equal(prepared.ok, true)
  if (!prepared.ok) return
  assert.equal(prepared.url.toString(), 'https://up.example/v1/users/u1/notes?page=2')
  assert.equal(prepared.body, JSON.stringify({ text: 'hi', tags: [1] }))
})

test('import requests need explicit numeric defaults and treat enabled as opt-in', () => {
  const base = { mode: 'import', document: '{}', codes: ['a', 'a'], usageUnits: 0, timeoutMs: 1000 }
  assert.deepEqual(parseOpenApiImportRequest(base), { ok: true, value: { ...base, codes: ['a'], chargeOn: '2xx', enabled: false } })
  assert.equal(parseOpenApiImportRequest({ ...base, mode: 'preview', codes: undefined }).ok, true)
  for (const bad of [null, { ...base, mode: 'write' }, { ...base, document: {} }, { ...base, codes: [] }, { ...base, codes: [1] }, { ...base, usageUnits: '' }, { ...base, usageUnits: 10001 }, { ...base, timeoutMs: null }, { ...base, timeoutMs: 1 }, { ...base, enabled: 'true' }, { ...base, chargeOn: 'all' }]) assert.equal(parseOpenApiImportRequest(bad).ok, false, JSON.stringify(bad))
})
