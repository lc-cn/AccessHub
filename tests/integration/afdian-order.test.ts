import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readAfdianOrderResponse } from '../../lib/afdian-orders.ts'
import { parseAfdianWebhook, type PaidAfdianOrder } from '../../lib/afdian-webhook.ts'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let commerce: typeof import('../../lib/commerce-orchestration.ts')

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  process.env.DATABASE_URL = database.url
  commerce = await import('../../lib/commerce-orchestration.ts')
  await database.client.query(`INSERT INTO "subscription_plans" ("id", "name", "rank") VALUES ('pro', 'Pro', 100)`)
  await database.client.query(`INSERT INTO "skus" ("id", "code", "name", "kind", "planId", "credits") VALUES ('sku-pro', 'PRO', 'Pro', 'plan', 'pro', NULL), ('sku-pack', 'PACK', 'Pack', 'credits', NULL, 10)`)
  await database.client.query(`INSERT INTO "provider_offer_mappings" ("id", "providerId", "externalOfferType", "externalOfferId", "skuId") VALUES ('m1', 'psp-afdian', 'sku', 'premium', 'sku-pro'), ('m2', 'psp-afdian', 'sku', 'pack', 'sku-pack')`)
})
after(() => database?.drop())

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
  await commerce.retryFailedAfdianOrders(afdian(paidOrder('order-late')))
  assert.deepEqual(await orderRows('order-late'), [], 'not due yet')
  await database.client.query(`UPDATE "provider_events" SET "nextAttemptAt" = '2020-01-01' WHERE "id" = $1`, [id])
  await Promise.all([1, 2].map(() => commerce.retryFailedAfdianOrders(afdian(paidOrder('order-late')))))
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
  await commerce.retryFailedAfdianOrders(afdian(paidOrder('order-unmapped', { sku_detail: [{ sku_id: 'other', count: 1 }] })))
  const event = await eventRow(id)
  assert.deepEqual([event.status, event.nextAttemptAt], ['failed', null])
})
