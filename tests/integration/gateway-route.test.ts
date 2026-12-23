import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let upstream: Server
let gateway: typeof import('../../app/api/gateway/[service]/[api]/route.ts')
let createApiKey: typeof import('../../lib/api-keys.ts').createApiKey
const received: IncomingMessage[] = []

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  upstream = createServer((request, response) => {
    received.push(request)
    request.resume()
    const status = Number(new URL(request.url!, 'http://upstream').searchParams.get('status') || 200)
    if (status === 0) return void request.socket.destroy()
    // Slow enough for concurrent calls to overlap.
    setTimeout(() => response.writeHead(status, { 'content-type': 'text/html' }).end('<script>1</script>'), 30)
  })
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  process.env.DATABASE_URL = database.url
  process.env.PRIVATE_SERVICES = `DEMO=http://127.0.0.1:${(upstream.address() as AddressInfo).port}`
  process.env.GATEWAY_IDENTITY_SERVICES = 'demo'
  gateway = await import('../../app/api/gateway/[service]/[api]/route.ts')
  ;({ createApiKey } = await import('../../lib/api-keys.ts'))
  await database.client.query(`INSERT INTO "subscription_plans" ("id", "name", "rank", "isDefault", "rateLimit", "dailyLimit") VALUES ('free', 'Free', 0, true, 6, 3)`)
  await database.client.query(`INSERT INTO "api_services" ("id", "code", "name", "transport", "bindingName", "baseUrl")
    VALUES ('demo', 'demo', 'Demo', 'worker_binding', 'DEMO', 'https://demo.internal'), ('other', 'other', 'Other', 'worker_binding', 'DEMO', 'https://other.internal')`)
  await database.client.query(`INSERT INTO "service_apis" ("id", "serviceId", "code", "name", "path", "method", "methods", "parameters", "usageUnits")
    SELECT "id" || '-ping', "id", 'ping', 'Ping', '/ping', 'GET', ARRAY['GET'], '[{"name":"status","location":"query","dataType":"number","required":false,"description":""}]'::jsonb, 1 FROM "api_services"`)
})
after(async () => {
  upstream?.close()
  await database?.drop()
})

async function createCaller({ credits = 0, subject }: { credits?: number; subject?: string } = {}) {
  const userId = randomUUID()
  await database.client.query('INSERT INTO "user" ("id", "name", "email") VALUES ($1, $1, $1)', [userId])
  if (credits) await database.client.query('INSERT INTO "credit_grants" ("id", "userId", "credits", "remainingCredits") VALUES ($1, $1, $2, $2)', [userId, credits])
  if (subject) await database.client.query(`INSERT INTO "account" ("id", "accountId", "providerId", "userId") VALUES ($1, $2, 'profilehub', $1)`, [userId, subject])
  const { token } = await createApiKey(userId, { name: 'test', expiresAt: null })
  const call = (query = '', headers: Record<string, string> = { authorization: `Bearer ${token}` }, service = 'demo') =>
    gateway.GET(new Request(`https://access.example/api/gateway/${service}/ping${query}`, { headers }), { params: Promise.resolve({ service, api: 'ping' }) })
  const used = async () => (await database.client.query('SELECT coalesce(sum("requestCount"), 0)::int AS total FROM "api_usage" WHERE "userId" = $1', [userId])).rows[0].total
  return { userId, call, used }
}

test('concurrent calls reach the upstream only as often as the allowance permits', async () => {
  const { call, used } = await createCaller()
  received.length = 0
  const statuses = (await Promise.all(Array.from({ length: 10 }, () => call()))).map((response) => response.status).sort()
  assert.deepEqual(statuses, [200, 200, 200, ...Array(7).fill(429)])
  assert.equal(received.length, 3)
  assert.equal(await used(), 3)
})

test('unsuccessful calls are refunded but still count against the rate limit', async () => {
  const { userId, call, used } = await createCaller()
  for (const [query, status] of [['?status=500', 500], ['?status=404', 404], ['?status=0', 502], ['?status=503', 503], ['?status=500', 500], ['', 200]] as const) {
    const response = await call(query)
    assert.equal(response.status, status)
    assert.equal(await used(), status === 200 ? 1 : 0)
  }
  const limited = await call()
  assert.equal(limited.status, 429)
  assert.equal((await limited.json()).period, 'minute')
  const { rows } = await database.client.query('SELECT "id", "responseStatus", "chargedUsageUnits" FROM "gateway_requests" WHERE "userId" = $1 ORDER BY "createdAt"', [userId])
  assert.deepEqual(rows.map((row) => row.chargedUsageUnits), [0, 0, 0, 0, 0, 1, 0])
  assert.equal(rows.at(-1)!.id, limited.headers.get('x-request-id'))
})

test('credits are restored with a matching ledger entry', async () => {
  const { userId, call } = await createCaller({ credits: 2 })
  for (let index = 0; index < 3; index += 1) assert.equal((await call()).status, 200)
  const response = await call('?status=500')
  assert.equal(response.headers.get('x-accesshub-allowance-source'), 'credits')
  assert.equal(response.headers.get('x-accesshub-usage-units'), '0')
  const { rows } = await database.client.query('SELECT "delta", "balanceAfter", "reason" FROM "credit_transactions" WHERE "userId" = $1 ORDER BY "createdAt"', [userId])
  assert.deepEqual(rows, [{ delta: -1, balanceAfter: 1, reason: 'api_usage' }, { delta: 1, balanceAfter: 2, reason: 'api_usage_refund' }])
})

test('listed services learn the caller, other services do not, and callers cannot forge it', async () => {
  const { userId, call } = await createCaller({ subject: 'profilehub-sub-1' })
  received.length = 0
  const key = { ...(await keyHeader(userId)), 'x-accesshub-user-id': 'forged', 'x-accesshub-subject': 'forged' }
  const response = await call('', key)
  await call('', key, 'other')
  assert.equal(received[0].headers['x-accesshub-user-id'], userId)
  assert.equal(received[0].headers['x-accesshub-subject'], 'profilehub-sub-1')
  assert.equal(received[0].headers['x-request-id'], response.headers.get('x-request-id'))
  assert.equal(received[0].headers.authorization, undefined)
  assert.equal(received[1].headers['x-accesshub-user-id'], undefined)
  assert.equal(received[1].headers['x-accesshub-subject'], undefined)
})

test('a browser session cookie is not a gateway credential and content is sandboxed', async () => {
  const { call } = await createCaller()
  assert.equal((await call('', { cookie: 'better-auth.session_token=anything' })).status, 401)
  const response = await call()
  assert.match(response.headers.get('content-security-policy')!, /^sandbox/)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
})

test('each API decides which successful answers use up allowance', async () => {
  // The seeded row has no explicit rule, like every API that existed before the setting.
  for (const [rule, charged] of [[null, 0], ['200', 0], ['2xx', 1]] as const) {
    if (rule) await database.client.query(`UPDATE "service_apis" SET "chargeOn" = $1 WHERE "id" = 'demo-ping'`, [rule])
    for (const status of [201, 202, 204]) {
      const { call, used } = await createCaller()
      const response = await call(`?status=${status}`)
      assert.equal(response.status, status)
      assert.equal(response.headers.get('x-accesshub-usage-units'), String(charged))
      assert.equal(await used(), charged)
    }
    const { call, used } = await createCaller()
    for (const status of [304, 404, 500]) await call(`?status=${status}`)
    assert.equal(await used(), 0)
    await call()
    assert.equal(await used(), 1)
  }
  await assert.rejects(database.client.query(`UPDATE "service_apis" SET "chargeOn" = 'any' WHERE "id" = 'demo-ping'`), /service_apis_charge_on_valid/)
  await database.client.query(`UPDATE "service_apis" SET "chargeOn" = '200' WHERE "id" = 'demo-ping'`)
})

async function keyHeader(userId: string) {
  const { token } = await createApiKey(userId, { name: 'second', expiresAt: null })
  return { authorization: `Bearer ${token}` }
}
