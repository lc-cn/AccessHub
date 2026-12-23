import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readAfdianOrderResponse } from '../../lib/afdian-orders.ts'
import { parseAfdianWebhook, type PaidAfdianOrder } from '../../lib/afdian-webhook.ts'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let commerce: typeof import('../../lib/commerce-orchestration.ts')
let storefront: typeof import('../../lib/storefront.ts')
let products: typeof import('../../app/api/downstream/v1/products/route.ts').GET
let projectsModule: typeof import('../../lib/projects.ts')
const realFetch = globalThis.fetch
let messages: string[] = []
const start = new Date(Date.now() - 60_000)

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  Object.assign(process.env, { DATABASE_URL: database.url, SERVICE_CREDENTIALS_KEY: 'test-only-service-credential-key-32-bytes', PROFILEHUB_ISSUER_URL: 'https://id.example', BETTER_AUTH_URL: 'https://hub.example', AFDIAN_USER_ID: 'creator', AFDIAN_ADMIN_TOKEN: 'secret' })
  globalThis.fetch = (async (_url: string, init: RequestInit) => { messages.push(String(init.body)); return Response.json({ ec: 200 }) }) as typeof fetch
  commerce = await import('../../lib/commerce-orchestration.ts')
  storefront = await import('../../lib/storefront.ts')
  projectsModule = await import('../../lib/projects.ts')
  ;({ GET: products } = await import('../../app/api/downstream/v1/products/route.ts'))
  const query = (text: string) => database.client.query(text)
  await query(`INSERT INTO "user" ("id", "name", "email") VALUES ('admin', 'A', 'a'), ('buyer', 'B', 'b'), ('unlinked', 'U', 'u'), ('paused', 'P', 'p')`)
  await query(`UPDATE "user" SET "suspendedAt" = now() WHERE "id" = 'paused'`)
  await query(`INSERT INTO "account" ("id", "accountId", "providerId", "userId") VALUES ('1', 'sub-1', 'profilehub', 'buyer'), ('2', 'sub-2', 'profilehub', 'paused'), ('3', 'linked-afdian', 'afdian', 'admin')`)
  await query(`INSERT INTO "projects" ("id", "code", "name") VALUES ('shop', 'shop', 'Shop'), ('other', 'other', 'Other')`)
  await query(`INSERT INTO "subscription_plans" ("id", "name", "rank") VALUES ('pro', 'Pro', 100)`)
  await query(`INSERT INTO "skus" ("id", "code", "name", "kind", "projectId", "externalProduct", "durationValue", "active") VALUES
    ('h1', 'H1', 'Monthly', 'external', 'shop', 'basic', 1, true), ('h12', 'H12', 'Yearly', 'external', 'shop', 'basic', 12, true),
    ('code', 'CODE', 'By code', 'external', 'shop', 'gift', 1, true), ('old', 'OLD', 'Old', 'external', 'shop', 'retired', 1, false), ('o', 'O', 'Theirs', 'external', 'other', 'secret', 1, true)`)
  await query(`INSERT INTO "skus" ("id", "code", "name", "kind", "planId") VALUES ('plan', 'PLAN', 'Pro', 'plan', 'pro')`)
  await query(`INSERT INTO "provider_offer_mappings" ("id", "providerId", "externalOfferType", "externalOfferId", "skuId") VALUES
    ('m1', 'psp-afdian', 'plan', 'offer-1', 'h1'), ('m2', 'psp-afdian', 'plan', 'offer-old', 'old'), ('m3', 'psp-afdian', 'sku', 'model', 'code'), ('m4', 'psp-afdian', 'plan', 'offer-plan', 'plan')`)
})
after(() => { globalThis.fetch = realFetch; return database?.drop() })

const reference = async (userId: string) => new URL((await storefront.startCheckout('h1', userId))!).searchParams.get('remark')!
const pay = async (outTradeNo: string, changes: Record<string, unknown>, beforeDelivery?: () => Promise<unknown>) => {
  const order = { out_trade_no: outTradeNo, status: 2, user_id: 'payer', plan_id: 'offer-1', month: 2, total_amount: '60.00', sku_detail: [], ...changes }
  const raw = JSON.stringify({ data: { type: 'order', order: { ...order, remark: '' } } })
  const { providerEventId } = await commerce.recordAfdianProviderEvent(raw, parseAfdianWebhook(raw) as PaidAfdianOrder)
  const queryOrder = async (id: string) => readAfdianOrderResponse({ ec: 200, data: { list: [order] } }, id)
  messages = []
  const result = await commerce.fulfillAfdianProviderEvent(providerEventId, { queryOrder })
  await beforeDelivery?.()
  const delivery = await commerce.deliverAfdianProviderEvent(providerEventId)
  return { ...result, delivery: delivery.outcome, again: () => commerce.fulfillAfdianProviderEvent(providerEventId, { queryOrder }) }
}
const events = async (orderId: string) => (await database.client.query(`SELECT "data" FROM "project_events" WHERE "data"->>'orderId' = $1`, [orderId])).rows.map((row) => row.data)
const codes = async (orderId: string) => (await database.client.query('SELECT "redeemedBy" FROM "redeem_codes" WHERE "orderId" = $1', [orderId])).rows.map((row) => row.redeemedBy)

test('a project lists only its own products on sale, and where they can be bought', async () => {
  const { token } = (await projectsModule.issueProjectCredentials('shop', 'admin'))!
  const list = (authorization: string) => products(new Request('https://x.example/api/downstream/v1/products', { headers: { authorization } }))
  assert.equal((await list('Bearer ahp_wrong')).status, 401)
  assert.deepEqual(await (await list(`Bearer ${token}`)).json(), { application: 'shop', products: [
    { product: 'basic', items: [{ name: 'Monthly', months: 1 }, { name: 'Yearly', months: 12 }], purchaseUrl: 'https://hub.example/buy/shop/basic' },
    { product: 'gift', items: [{ name: 'By code', months: 1 }], purchaseUrl: null },
  ] })
})

test('the purchase page offers only what can be paid for', async () => {
  assert.deepEqual((await storefront.readStorefront('shop', 'basic'))?.items.map((item) => item.id), ['h1'])
  for (const [project, product] of [['shop', 'gift'], ['shop', 'retired'], ['other', 'secret'], ['none', 'basic']]) assert.equal(await storefront.readStorefront(project, product), null)
  for (const sku of ['h12', 'old', 'plan', '']) assert.equal(await storefront.startCheckout(sku, 'buyer'), null)
})

test('a user keeps one reference, which the payer can see', async () => {
  const [first, second] = await Promise.all([1, 2].map(() => storefront.startCheckout('h1', 'buyer')))
  assert.equal(first, second)
  const url = new URL(first!)
  assert.equal(url.searchParams.get('plan_id'), 'offer-1')
  assert.match(url.searchParams.get('remark')!, /^AH-[0-9A-F]{24}$/)
  assert.notEqual(await reference('unlinked'), url.searchParams.get('remark'))
})

test('a purchase started here reaches the project without a code, once', async () => {
  assert.equal(await storefront.readCheckoutState({ skuId: 'h1', userId: 'buyer', since: start }), 'waiting')
  const paid = await pay('auto', { remark: await reference('buyer') })
  assert.equal(paid.projectEventIds.length, 1)
  assert.equal(paid.delivery, 'sent')
  assert.equal(messages.length, 1)
  assert.match(messages[0], /Shop：Monthly，2 个月/)
  assert.doesNotMatch(messages[0], /兑换码/)
  const [event] = await events(paid.orderId)
  assert.deepEqual([event.product, event.months, event.amount, event.buyer], ['basic', 2, '60.00', { issuer: 'https://id.example', subject: 'sub-1' }])
  assert.deepEqual(await codes(paid.orderId), ['buyer'])
  assert.deepEqual((await paid.again()).projectEventIds, [])
  assert.equal((await events(paid.orderId)).length, 1)
  assert.equal(await storefront.readCheckoutState({ skuId: 'h1', userId: 'buyer', since: start }), 'done')
  assert.equal(await storefront.readCheckoutState({ skuId: 'h1', userId: 'unlinked', since: start }), 'waiting')
})

test('the reference is found in an edited remark', async () => {
  const paid = await pay('remark', { remark: `谢谢 ${(await reference('buyer')).toLowerCase()} 加油` })
  assert.deepEqual(await codes(paid.orderId), ['buyer'])
})

test('without a usable buyer the code is sent as before', async () => {
  for (const [name, changes, owner] of [
    ['none', { remark: '你好' }, null], ['unknown', { remark: `AH-${'0'.repeat(24)}` }, null],
    ['unlinked', { remark: await reference('unlinked') }, null], ['paused', { remark: await reference('paused') }, null],
    ['other-account', { user_id: 'linked-afdian', remark: await reference('buyer') }, 'admin'], ['hidden-field', { custom_order_id: await reference('buyer') }, null],
  ] as const) {
    const paid = await pay(`fallback-${name}`, changes)
    assert.equal(paid.delivery, 'sent', name)
    assert.equal(messages.length, 1, name)
    assert.deepEqual([await codes(paid.orderId), await events(paid.orderId)], [[null], []], name)
    const { rows: [order] } = await database.client.query('SELECT "userId" FROM "orders" WHERE "id" = $1', [paid.orderId])
    assert.equal(order.userId, owner, name)
  }
  assert.equal(await storefront.readCheckoutState({ skuId: 'h1', userId: 'unlinked', since: start }), 'code')
})

test('a disabled project loses neither the order nor an event number', async () => {
  const sequence = async () => (await database.client.query(`SELECT "lastEventSequence" FROM "projects" WHERE "id" = 'shop'`)).rows[0].lastEventSequence
  const token = await reference('buyer')
  const before = await sequence()
  await database.client.query(`UPDATE "projects" SET "enabled" = false WHERE "id" = 'shop'`)
  const paid = await pay('disabled', { remark: token })
  assert.deepEqual([paid.delivery, await codes(paid.orderId), await sequence()], ['sent', [null], before])
  await database.client.query(`UPDATE "projects" SET "enabled" = true WHERE "id" = 'shop'`)
})

test('a plan bought with a reference still sends its code', async () => {
  const paid = await pay('plan', { plan_id: 'offer-plan', remark: await reference('buyer') })
  assert.deepEqual([paid.delivery, await codes(paid.orderId)], ['sent', [null]])
  const { rows: [order] } = await database.client.query('SELECT "userId", "startedBy" FROM "orders" WHERE "id" = $1', [paid.orderId])
  assert.deepEqual([order.userId, order.startedBy], [null, 'buyer'])
})

test('a code redeemed before its message is not picked up again', async () => {
  const paid = await pay('by-hand', {}, () => database.client.query(`UPDATE "redeem_codes" SET "redeemedAt" = now(), "redeemedBy" = 'buyer' WHERE "orderId" IN (SELECT "id" FROM "orders" WHERE "externalOrderId" = 'by-hand')`))
  assert.deepEqual([paid.delivery, messages], ['not_requested', []])
  const { rows: [order] } = await database.client.query('SELECT "deliveryStatus" FROM "orders" WHERE "id" = $1', [paid.orderId])
  assert.equal(order.deliveryStatus, 'not_requested')
})
