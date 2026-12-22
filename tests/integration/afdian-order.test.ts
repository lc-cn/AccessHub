import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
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

test('an order with several products grants each product once per purchased item', async () => {
  const order = { out_trade_no: 'order-1', status: 2, user_id: 'buyer', plan_id: 'shop', month: 1, total_amount: '49.00', sku_detail: [{ sku_id: 'premium', count: 1 }, { sku_id: 'pack', count: 3 }, { sku_id: 'postcard', count: 5 }] }
  const raw = JSON.stringify({ data: { type: 'order', order } })
  const { providerEventId } = await commerce.recordAfdianProviderEvent(raw, { outcome: 'paid', order, outTradeNo: 'order-1', afdianUserId: 'buyer', months: 1 })
  const result = await commerce.fulfillAfdianProviderEvent(providerEventId)
  assert.equal(result.codeCount, 4)
  const { rows: codes } = await database.client.query('SELECT "kind", "planId", "credits", count(*)::int AS count FROM "redeem_codes" WHERE "orderId" = $1 GROUP BY 1, 2, 3 ORDER BY 1', [result.orderId])
  assert.deepEqual(codes, [{ kind: 'credits', planId: null, credits: 10, count: 3 }, { kind: 'plan', planId: 'pro', credits: null, count: 1 }])
  const { rows: subscriptions } = await database.client.query('SELECT "planId", "skuId" FROM "subscriptions"')
  assert.deepEqual(subscriptions, [{ planId: 'pro', skuId: 'sku-pro' }])
  const { rows: [log] } = await database.client.query(`SELECT "detail" FROM "activity_logs" WHERE "action" = 'order.received'`)
  assert.match(log.detail, /postcard/)
  assert.equal((await commerce.fulfillAfdianProviderEvent(providerEventId)).duplicate, true)
})
