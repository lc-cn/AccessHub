import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { readAfdianOrderResponse } from '../../lib/afdian-orders.ts'
import { parseAfdianWebhook, type PaidAfdianOrder } from '../../lib/afdian-webhook.ts'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let commerce: typeof import('../../lib/commerce-orchestration.ts')
let retries: typeof import('../../lib/afdian-order-retry.ts')
const realFetch = globalThis.fetch
/** Outcome of the next private messages; nothing in this file reaches Afdian. */
let messages = { accepted: true, sent: 0, last: '' }

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  process.env.DATABASE_URL = database.url
  process.env.AFDIAN_USER_ID = 'creator'
  process.env.AFDIAN_ADMIN_TOKEN = 'secret'
  globalThis.fetch = (async (_url: string, init: RequestInit) => { messages.sent += 1; messages.last = decodeURIComponent(String(init.body));  return Response.json(messages.accepted ? { ec: 200 } : { ec: 500, em: 'busy' }) }) as typeof fetch
  commerce = await import('../../lib/commerce-orchestration.ts')
  retries = await import('../../lib/afdian-order-retry.ts')
  await database.client.query(`INSERT INTO "user" ("id", "name", "email") VALUES ('admin', 'Admin', 'admin')`)
  await database.client.query(`INSERT INTO "subscription_plans" ("id", "name", "rank") VALUES ('pro', 'Pro', 100)`)
  await database.client.query(`INSERT INTO "skus" ("id", "code", "name", "kind", "planId", "credits") VALUES ('sku-pro', 'PRO', 'Pro', 'plan', 'pro', NULL), ('sku-pack', 'PACK', 'Pack', 'credits', NULL, 10)`)
  await database.client.query(`INSERT INTO "provider_offer_mappings" ("id", "providerId", "externalOfferType", "externalOfferId", "skuId") VALUES ('m1', 'psp-afdian', 'sku', 'premium', 'sku-pro'), ('m2', 'psp-afdian', 'sku', 'pack', 'sku-pack')`)
})
after(() => { globalThis.fetch = realFetch; return database?.drop() })
beforeEach(() => { messages = { accepted: true, sent: 0, last: '' } })

type Order = Record<string, unknown> & { out_trade_no: string }
const paidOrder = (outTradeNo: string, changes: Record<string, unknown> = {}): Order => ({ out_trade_no: outTradeNo, status: 2, user_id: 'buyer', plan_id: 'shop', month: 1, total_amount: '30.00', sku_detail: [{ sku_id: 'premium', count: 1 }], ...changes })
/** Stands in for Afdian's order query; `null` means Afdian does not know the order. */
const afdian = (order: Order | null) => ({ queryOrder: async (outTradeNo: string) => readAfdianOrderResponse({ ec: 200, data: { list: order ? [order] : [] } }, outTradeNo) })
const receive = async (order: Order) => {
  const raw = JSON.stringify({ data: { type: 'order', order } })
  const parsed = parseAfdianWebhook(raw)
  assert.equal(parsed.outcome, 'paid')
  return (await commerce.recordAfdianProviderEvent(raw, parsed as PaidAfdianOrder)).providerEventId
}
const eventRow = async (id: string) => (await database.client.query('SELECT "status", "error", "nextAttemptAt", "attemptCount" FROM "provider_events" WHERE "id" = $1', [id])).rows[0]
const orderRows = async (outTradeNo: string) => (await database.client.query('SELECT "id", "amount", "externalCustomerId", "termMonths" FROM "orders" WHERE "externalOrderId" = $1', [outTradeNo])).rows

test('an order with several products grants each product once per purchased item', async () => {
  const order = paidOrder('order-1', { sku_detail: [{ sku_id: 'premium', count: 1 }, { sku_id: 'pack', count: 3 }, { sku_id: 'postcard', count: 5 }] })
  const providerEventId = await receive(order)
  const result = await commerce.fulfillAfdianProviderEvent(providerEventId, afdian(order))
  assert.equal(result.codeCount, 4)
  const { rows: codes } = await database.client.query('SELECT "kind", "planId", "credits", count(*)::int AS count FROM "redeem_codes" WHERE "orderId" = $1 GROUP BY 1, 2, 3 ORDER BY 1', [result.orderId])
  assert.deepEqual(codes, [{ kind: 'credits', planId: null, credits: 10, count: 3 }, { kind: 'plan', planId: 'pro', credits: null, count: 1 }])
  const { rows: subscriptions } = await database.client.query('SELECT "planId", "skuId" FROM "subscriptions"')
  assert.deepEqual(subscriptions, [{ planId: 'pro', skuId: 'sku-pro' }])
  const { rows: [log] } = await database.client.query(`SELECT "detail" FROM "activity_logs" WHERE "action" = 'order.received'`)
  assert.match(log.detail, /postcard/)
  assert.equal((await commerce.fulfillAfdianProviderEvent(providerEventId, afdian(null))).duplicate, true, 'a fulfilled order is not queried again')
})

test('a project product keeps the product it was sold as, and its message states the full term', async () => {
  await database.client.query(`INSERT INTO "projects" ("id", "code", "name") VALUES ('shop', 'shop', 'Shop')`)
  await database.client.query(`INSERT INTO "skus" ("id", "code", "name", "kind", "projectId", "externalProduct", "durationValue", "durationUnit") VALUES ('sku-host', 'HOST', 'Host', 'external', 'shop', 'hosting', 3, 'month')`)
  await database.client.query(`INSERT INTO "provider_offer_mappings" ("id", "providerId", "externalOfferType", "externalOfferId", "skuId") VALUES ('m3', 'psp-afdian', 'sku', 'host', 'sku-host')`)
  const order = paidOrder('order-project', { month: 2, sku_detail: [{ sku_id: 'host', count: 1 }] })
  const id = await receive(order)
  const { orderId } = await commerce.fulfillAfdianProviderEvent(id, afdian(order))
  const { rows } = await database.client.query('SELECT "projectId", "externalProduct", "durationValue" FROM "redeem_codes" WHERE "orderId" = $1', [orderId])
  assert.deepEqual(rows, [{ projectId: 'shop', externalProduct: 'hosting', durationValue: 6 }])
  await commerce.deliverAfdianProviderEvent(id)
  assert.match(messages.last, /6 个月内有效/)
})

test('an order unknown to Afdian grants nothing and is retried later', async () => {
  const id = await receive(paidOrder('order-unknown'))
  await assert.rejects(commerce.fulfillAfdianProviderEvent(id, afdian(null)), (error: { retryable?: boolean }) => error.retryable === true)
  assert.deepEqual(await orderRows('order-unknown'), [])
  const event = await eventRow(id)
  assert.equal(event.status, 'failed')
  assert.match(event.error, /查不到/)
  assert.ok(event.nextAttemptAt)
})

test('buyer, amount, months and products come from Afdian, not from the callback', async () => {
  const id = await receive(paidOrder('order-differs', { user_id: 'someone', month: 12, total_amount: '999.00', sku_detail: [{ sku_id: 'premium', count: 50 }] }))
  const result = await commerce.fulfillAfdianProviderEvent(id, afdian(paidOrder('order-differs')))
  assert.equal(result.codeCount, 1)
  const [order] = await orderRows('order-differs')
  assert.deepEqual([order.amount, order.externalCustomerId, order.termMonths], ['30.00', 'buyer', 1])
})

test('a failed order is retried once it is due, by one of several schedulers', async () => {
  const id = await receive(paidOrder('order-late'))
  await assert.rejects(commerce.fulfillAfdianProviderEvent(id, afdian(null)))
  await retries.retryFailedAfdianOrders(afdian(paidOrder('order-late')))
  assert.deepEqual(await orderRows('order-late'), [], 'not due yet')
  await database.client.query(`UPDATE "provider_events" SET "nextAttemptAt" = '2020-01-01' WHERE "id" = $1`, [id])
  await Promise.all([1, 2].map(() => retries.retryFailedAfdianOrders(afdian(paidOrder('order-late')))))
  assert.equal((await orderRows('order-late')).length, 1)
  const event = await eventRow(id)
  assert.deepEqual([event.status, event.nextAttemptAt, event.attemptCount], ['processed', null, 2])
})

test('retries stop after a week', async () => {
  const id = await receive(paidOrder('order-old'))
  await database.client.query(`UPDATE "provider_events" SET "createdAt" = now() - interval '8 days' WHERE "id" = $1`, [id])
  await assert.rejects(commerce.fulfillAfdianProviderEvent(id, afdian(null)))
  assert.equal((await eventRow(id)).nextAttemptAt, null)
})

test('a retried order without a product mapping is not scheduled again', async () => {
  const id = await receive(paidOrder('order-unmapped'))
  await assert.rejects(commerce.fulfillAfdianProviderEvent(id, afdian(null)))
  await database.client.query(`UPDATE "provider_events" SET "nextAttemptAt" = '2020-01-01' WHERE "id" = $1`, [id])
  await retries.retryFailedAfdianOrders(afdian(paidOrder('order-unmapped', { sku_detail: [{ sku_id: 'other', count: 1 }] })))
  const event = await eventRow(id)
  assert.deepEqual([event.status, event.nextAttemptAt], ['failed', null])
})

const age = (table: 'provider_events' | 'orders', key: string, value: string, idle: string, received = idle) => database.client.query(`UPDATE "${table}" SET "updatedAt" = now() - $2::interval, "createdAt" = now() - $3::interval WHERE "${key}" = $1`, [value, idle, received])
const delivery = async (outTradeNo: string) => (await database.client.query('SELECT "deliveryStatus", "deliveryAttempts" FROM "orders" WHERE "externalOrderId" = $1', [outTradeNo])).rows[0]

test('a message that failed is sent by a later run, exactly once', async () => {
  const order = paidOrder('order-message')
  const id = await receive(order)
  await commerce.fulfillAfdianProviderEvent(id, afdian(order))
  messages.accepted = false
  await age('orders', 'externalOrderId', 'order-message', '30 minutes')
  assert.deepEqual(await retries.retryFailedAfdianOrders(), { completed: 0, failed: 1 })
  messages = { accepted: true, sent: 0, last: '' }
  assert.deepEqual(await retries.retryFailedAfdianOrders(), { completed: 0, failed: 0 }, 'not due yet')
  await age('orders', 'externalOrderId', 'order-message', '30 minutes')
  await Promise.all([1, 2, 3].map(() => retries.retryFailedAfdianOrders()))
  assert.equal(messages.sent, 1)
  assert.deepEqual(await delivery('order-message'), { deliveryStatus: 'sent', deliveryAttempts: 2 })
})

test('a message with an unknown outcome is left to an administrator', async () => {
  const order = paidOrder('order-unknown-message')
  await commerce.fulfillAfdianProviderEvent(await receive(order), afdian(order))
  await database.client.query(`UPDATE "orders" SET "deliveryStatus" = 'unknown' WHERE "externalOrderId" = 'order-unknown-message'`)
  await age('orders', 'externalOrderId', 'order-unknown-message', '30 minutes')
  await retries.retryFailedAfdianOrders()
  assert.equal(messages.sent, 0)
})

test('an order interrupted while processing is recovered, unless it is still active', async () => {
  const order = paidOrder('order-stuck')
  const id = await receive(order)
  await database.client.query(`UPDATE "provider_events" SET "status" = 'processing', "workflowInstanceId" = 'order-' || "id" WHERE "id" = $1`, [id])
  assert.deepEqual(await retries.retryFailedAfdianOrders(afdian(order)), { completed: 0, failed: 0 })
  await age('provider_events', 'id', id, '1 day')
  await receive(order)
  assert.deepEqual(await retries.retryFailedAfdianOrders(afdian(order)), { completed: 1, failed: 0 })
  assert.equal((await delivery('order-stuck')).deliveryStatus, 'sent')
})

test('an administrator can process an old order again, but not one in progress or done', async () => {
  const order = paidOrder('order-ancient')
  const id = await receive(order)
  const retry = () => retries.retryAfdianOrder({ providerEventId: id, actorId: 'admin' }, afdian(order))
  await assert.rejects(retry(), /10 分钟/)
  await database.client.query(`UPDATE "provider_events" SET "status" = 'processing' WHERE "id" = $1`, [id])
  await age('provider_events', 'id', id, '30 days')
  assert.deepEqual(await retries.retryFailedAfdianOrders(afdian(order)), { completed: 0, failed: 0 })
  const results = await Promise.allSettled([retry(), retry()])
  assert.deepEqual(results.map((result) => result.status).sort(), ['fulfilled', 'rejected'])
  await age('provider_events', 'id', id, '30 days')
  await assert.rejects(retry(), /已处理完成/)
  assert.equal((await orderRows('order-ancient')).length, 1)
  assert.equal(messages.sent, 1)
})

test('a message interrupted while sending becomes unknown instead of being sent again', async () => {
  const order = paidOrder('order-interrupted')
  await commerce.fulfillAfdianProviderEvent(await receive(order), afdian(order))
  await database.client.query(`UPDATE "orders" SET "deliveryStatus" = 'sending' WHERE "externalOrderId" = 'order-interrupted'`)
  await retries.retryFailedAfdianOrders()
  assert.equal((await delivery('order-interrupted')).deliveryStatus, 'sending', 'may still be running')
  await age('orders', 'externalOrderId', 'order-interrupted', '30 minutes')
  await retries.retryFailedAfdianOrders()
  assert.equal((await delivery('order-interrupted')).deliveryStatus, 'unknown')
  assert.equal(messages.sent, 0)
})
