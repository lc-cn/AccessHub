import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let db: typeof import('../../lib/db/index.ts').db
let events: typeof import('../../lib/project-events.ts')
let projects: typeof import('../../lib/projects.ts')
let preview: typeof import('../../lib/redeem-preview.ts').previewRedeemCode
let accountChanged: typeof import('../../lib/redeem-preview.ts').accountChanged
let purchases: typeof import('../../lib/account/read-models.ts').getAccountProjectPurchases

const query = (text: string, values: unknown[] = []) => database.client.query(text, values)

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  process.env.DATABASE_URL = database.url
  process.env.SERVICE_CREDENTIALS_KEY = 'test-only-service-credential-key-32-bytes'
  process.env.PROFILEHUB_ISSUER_URL = 'https://id.example/'
  ;({ db } = await import('../../lib/db/index.ts'))
  events = await import('../../lib/project-events.ts')
  projects = await import('../../lib/projects.ts')
  ;({ previewRedeemCode: preview, accountChanged } = await import('../../lib/redeem-preview.ts'))
  ;({ getAccountProjectPurchases: purchases } = await import('../../lib/account/read-models.ts'))
  await query(`INSERT INTO "user" ("id", "name", "email") VALUES ('admin', 'Admin', 'admin'), ('buyer', 'Buyer', 'buyer@example.test'), ('unlinked', 'Unlinked', 'unlinked')`)
  await query(`INSERT INTO "account" ("id", "accountId", "providerId", "userId") VALUES ('a', 'sub-1', 'profilehub', 'buyer')`)
  await query(`INSERT INTO "projects" ("id", "code", "name", "siteUrl", "webhookUrl") VALUES ('shop', 'shop', 'Shop', 'https://shop.example', 'https://shop.example/hook')`)
  await query(`INSERT INTO "skus" ("id", "code", "name", "kind", "projectId", "externalProduct") VALUES ('sku', 'SKU', 'Hosting', 'external', 'shop', 'basic')`)
})
after(() => database?.drop())

const external = async () => {
  const id = randomUUID()
  await query(`INSERT INTO "redeem_codes" ("id", "code", "kind", "durationValue", "durationUnit", "skuId", "projectId", "externalProduct") VALUES ($1, $1, 'external', 3, 'month', 'sku', 'shop', 'basic')`, [id])
  return id
}

test('shows what a code gives without using it', async () => {
  const code = await external()
  const result = await preview(db, { code, userId: 'buyer' })
  assert.deepEqual(result, { ok: true, value: { code, kind: 'external', title: 'Shop · Hosting', projectName: 'Shop', credits: null, durationValue: 3, durationUnit: 'month', account: { id: 'buyer', name: 'Buyer', email: 'buyer@example.test' } } })
  assert.equal((await query('SELECT "redeemedAt" FROM "redeem_codes" WHERE "id" = $1', [code])).rows[0].redeemedAt, null)
})

test('a confirmation counts only for the account it named', () => {
  assert.equal(accountChanged('buyer', 'buyer'), false)
  assert.equal(accountChanged('buyer', 'unlinked'), true)
  assert.equal(accountChanged(null, 'buyer'), true)
  assert.equal(accountChanged(undefined, 'buyer'), false, 'older clients send no account')
})

test('says why a code cannot be redeemed, and never by whom it was used', async () => {
  const reason = async (code: string, userId = 'buyer') => { const result = await preview(db, { code, userId }); return result.ok ? null : result.code }
  assert.equal(await reason('missing'), 'code_not_found')
  const code = await external()
  assert.equal(await reason(code, 'unlinked'), 'profilehub_not_linked')
  await query(`UPDATE "projects" SET "enabled" = false WHERE "id" = 'shop'`)
  assert.equal(await reason(code), 'project_disabled')
  await query(`UPDATE "projects" SET "enabled" = true WHERE "id" = 'shop'`)
  await query(`UPDATE "redeem_codes" SET "expiresAt" = now() - interval '2 days' WHERE "id" = $1`, [code])
  assert.equal(await reason(code), 'code_expired')
  await query(`UPDATE "redeem_codes" SET "redeemedAt" = now(), "redeemedBy" = 'buyer' WHERE "id" = $1`, [code])
  assert.equal(await reason(code), 'redeemed_by_you')
  assert.equal(await reason(code, 'unlinked'), 'code_redeemed')
  const other = await preview(db, { code, userId: 'unlinked' })
  assert.doesNotMatch(JSON.stringify(other), /buyer/i)
})

test('a buyer follows only their own project purchases, through to a revocation', async () => {
  const code = await external()
  const event = await db.transaction((tx) => events.recordPurchaseCompleted(tx, { grantId: code, skuId: 'sku', projectId: 'shop', product: 'basic', orderId: null, months: 3, buyer: { issuer: 'https://id.example', subject: 'sub-1' } }))
  assert.equal(event.siteUrl, 'https://shop.example')
  await query(`UPDATE "redeem_codes" SET "redeemedAt" = now() + interval '1 minute', "redeemedBy" = 'buyer' WHERE "id" = $1`, [code])
  const state = async () => { const [item] = await purchases('buyer'); return [item.id, item.state] }
  assert.deepEqual(await state(), [code, 'notifying'])
  await query(`UPDATE "project_events" SET "deliveryStatus" = 'delivered' WHERE "id" = $1`, [event.id])
  assert.deepEqual(await state(), [code, 'received'])
  await events.revokePurchase({ projectId: 'shop', eventId: event.id, actorId: 'admin' })
  assert.deepEqual(await state(), [code, 'revoked'])
  assert.deepEqual(await purchases('unlinked'), [])
})

test('the service address is kept when a client does not send it', async () => {
  const input = { code: 'shop', name: 'Shop', webhookUrl: 'https://shop.example/hook' }
  const save = async (body: Record<string, unknown>) => {
    const parsed = projects.parseProjectInput(body)
    assert.ok(parsed.ok)
    return (await projects.saveProject({ id: 'shop', actorId: 'admin', value: parsed.value }))?.siteUrl
  }
  assert.equal(await save(input), 'https://shop.example')
  assert.equal(await save({ ...input, siteUrl: 'https://new.example/app' }), 'https://new.example/app')
  assert.equal(await save({ ...input, siteUrl: '' }), null)
  for (const siteUrl of ['http://shop.example', 'javascript:alert(1)', 'https://localhost', 'https://shop.example/?a=1']) assert.equal(projects.parseProjectInput({ ...input, siteUrl }).ok, false, siteUrl)
})
