import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let db: typeof import('../../lib/db/index.ts').db
let lists: typeof import('../../lib/admin-lists.ts')
let setPlanBenefits: typeof import('../../lib/plan-benefits.ts').setPlanBenefits

const read = <R extends import('../../lib/admin-lists.ts').AdminListResource>(resource: R, search = '') => lists.readAdminList(db, resource, lists.parseAdminListQuery(new URLSearchParams(search)))
const ids = (page: { items: Array<{ id: string }> }) => page.items.map((item) => item.id)

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  process.env.DATABASE_URL = database.url
  ;({ db } = await import('../../lib/db/index.ts'))
  lists = await import('../../lib/admin-lists.ts')
  ;({ setPlanBenefits } = await import('../../lib/plan-benefits.ts'))
  const { client } = database
  await client.query(`INSERT INTO "user" ("id", "name", "email", "role", "createdAt")
    SELECT 'u' || n, 'User ' || n, 'u' || n || '@example.com', CASE WHEN n = 1 THEN 'admin' ELSE 'user' END, '2026-01-01'::timestamp + n * interval '1 hour' FROM generate_series(1, 45) n`)
  await client.query(`INSERT INTO "user" ("id", "name", "email", "createdAt") VALUES ('percent', '100%_done', 'p@example.com', '2025-01-01')`)
  await client.query(`INSERT INTO "subscription_plans" ("id", "name", "rank") VALUES ('pro', 'Pro', 100)`)
  await client.query(`INSERT INTO "permissions" ("id", "code", "name") VALUES ('call', 'service.call', 'Call'), ('draw', 'service.draw', 'Draw')`)
  await client.query(`INSERT INTO "skus" ("id", "code", "name", "kind", "planId") VALUES ('s1', 'PRO-1', 'Pro month', 'plan', 'pro')`)
  await client.query(`INSERT INTO "orders" ("id", "providerId", "externalOrderId", "externalOfferTitle", "skuId", "deliveryStatus", "createdAt") VALUES
    ('sent', 'psp-afdian', 'x-sent', 'Month', 's1', 'sent', '2026-01-06'),
    ('unknown', 'psp-afdian', 'x-unknown', 'Month', 's1', 'unknown', '2026-01-05'),
    ('event-failed', 'psp-afdian', 'x-failed', 'Month', 's1', 'pending', '2026-01-04'),
    ('pending', 'psp-afdian', 'x-pending', 'Month', 's1', 'pending', '2026-01-03'),
    ('legacy', 'psp-afdian', 'x-legacy', 'Month', 's1', 'not_requested', '2026-01-02'),
    ('legacy-codes', 'psp-afdian', 'x-legacy-codes', 'Year', NULL, 'not_requested', '2026-01-01')`)
  await client.query(`INSERT INTO "provider_events" ("id", "providerId", "externalEventId", "type", "status", "error", "rawPayload") VALUES
    ('e1', 'psp-afdian', 'x-failed', 'order.paid', 'failed', 'no mapping', '{}'), ('e2', 'psp-afdian', 'x-sent', 'order.paid', 'processed', NULL, '{}')`)
  await client.query(`INSERT INTO "redeem_codes" ("id", "code", "kind", "planId", "skuId", "orderId", "redeemedAt", "redeemedBy", "expiresAt") VALUES
    ('c1', 'AFD-ONE', 'plan', 'pro', 's1', 'sent', now(), 'u2', NULL), ('c2', 'AFD-TWO', 'plan', 'pro', NULL, 'legacy-codes', NULL, NULL, NULL), ('c3', 'AFD-OLD', 'plan', 'pro', 's1', NULL, NULL, NULL, '2020-01-01')`)
  await client.query(`INSERT INTO "payments" ("id", "orderId", "status", "amount") VALUES ('p1', 'sent', 'succeeded', '30.00')`)
})
after(() => database?.drop())

test('pages through every row once and reports the total', async () => {
  const pages = await Promise.all([read('users'), read('users', 'page=2'), read('users', 'page=3')])
  assert.deepEqual(pages.map((page) => page.items.length), [20, 20, 6])
  assert.equal(new Set(pages.flatMap(ids)).size, 46)
  assert.equal(pages[0].total, 46)
  assert.equal(pages[0].items[0].id, 'u45')
  assert.deepEqual(ids(await read('users', 'sort=createdAt')).slice(0, 2), ['percent', 'u1'])
})

test('counts every status for the search, whichever status is chosen', async () => {
  const page = await read('users', 'q=u1%40&status=user')
  assert.deepEqual(page.counts, { all: 1, admin: 1, user: 0, suspended: 0 })
  assert.equal(page.total, 0)
  assert.deepEqual(ids(page), [])
})

test('finds suspended users, who keep their role', async () => {
  await database.client.query(`UPDATE "user" SET "suspendedAt" = now() WHERE "id" IN ('u1', 'u2')`)
  const page = await read('users', 'status=suspended&sort=createdAt')
  assert.deepEqual(ids(page), ['u1', 'u2'])
  assert.equal(page.total, 2)
  assert.ok(page.items.every((item) => item.suspendedAt))
  assert.deepEqual([page.counts.all, page.counts.admin, page.counts.user], [46, 1, 45])
  assert.deepEqual(ids(await read('users', 'status=admin')), ['u1'])
  await database.client.query(`UPDATE "user" SET "suspendedAt" = NULL`)
})

test('searches wildcard characters literally and ignores unknown sort columns', async () => {
  assert.deepEqual(ids(await read('users', 'q=%25_&sort=password')), ['percent'])
  assert.equal((await read('users', 'sort=constructor')).items[0].id, 'u45')
  const unknown = await read('users', 'status=constructor')
  assert.deepEqual([unknown.total, unknown.items], [0, []])
})

test('derives where each order stands', async () => {
  const page = await read('orders')
  assert.deepEqual(page.items.map((order) => [order.id, order.lifecycle]), [
    ['sent', 'complete'], ['unknown', 'unknown'], ['event-failed', 'failed'], ['pending', 'processing'], ['legacy', 'unavailable'], ['legacy-codes', 'complete'],
  ])
  assert.equal(page.counts.attention, 2)
  const attention = await read('orders', 'status=attention')
  assert.deepEqual(ids(attention), ['unknown', 'event-failed'])
  assert.equal(attention.total, 2)
  assert.equal(attention.items[1].error, 'no mapping')
  assert.deepEqual(ids(await read('orders', 'q=AFD-TWO')), ['legacy-codes'])
})

test('narrows codes to a SKU and tells used codes from expired ones', async () => {
  const page = await read('redeem-codes', 'sku=s1')
  assert.deepEqual(page.counts, { all: 2, redeemed: 1, expired: 1 })
  assert.deepEqual(ids(await read('redeem-codes', 'status=available')), ['c2'])
})

test('reads the remaining lists', async () => {
  for (const resource of ['subscriptions', 'payments', 'afdian-events', 'logs'] as const) assert.ok(Array.isArray((await read(resource, 'q=x&status=failed&plan=pro')).items), resource)
})

test('reads one order with its codes, payments and event', async () => {
  const order = await lists.readAdminOrder(db, 'sent')
  assert.equal(order?.codes[0].redeemedByName, 'User 2')
  assert.equal(order?.payments[0].amount, '30.00')
  assert.equal(order?.providerEvent?.id, 'e2')
  assert.equal(await lists.readAdminOrder(db, 'missing'), null)
})

test('replaces the benefits of a plan, or leaves them when one does not exist', async () => {
  const grants = async () => (await database.client.query(`SELECT "permissionId" FROM "plan_permission_grants" WHERE "planId" = 'pro' ORDER BY 1`)).rows.map((row) => row.permissionId)
  assert.equal((await setPlanBenefits('pro', ['call', 'draw'], 'u1')).ok, true)
  assert.deepEqual(await grants(), ['call', 'draw'])
  assert.deepEqual(await setPlanBenefits('pro', ['call', 'missing'], 'u1'), { ok: false, status: 400, error: '包含不存在的 API 权益' })
  assert.deepEqual(await grants(), ['call', 'draw'])
  assert.equal((await setPlanBenefits('pro', ['draw'], 'u1')).ok, true)
  assert.deepEqual(await grants(), ['draw'])
  assert.equal((await setPlanBenefits('missing', [], 'u1')).ok, false)
})
