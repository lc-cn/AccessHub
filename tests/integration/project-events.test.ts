import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let db: typeof import('../../lib/db/index.ts').db
let events: typeof import('../../lib/project-events.ts')
let projectsModule: typeof import('../../lib/projects.ts')
let pull: typeof import('../../app/api/downstream/v1/events/route.ts').GET
let signProjectEvent: typeof import('../../lib/project-event-format.ts').signProjectEvent
let projectId: string
let credentials: { token: string; signingSecret: string }

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  process.env.DATABASE_URL = database.url
  process.env.SERVICE_CREDENTIALS_KEY = 'test-only-service-credential-key-32-bytes'
  process.env.PROFILEHUB_ISSUER_URL = 'https://id.example/'
  ;({ db } = await import('../../lib/db/index.ts'))
  events = await import('../../lib/project-events.ts')
  projectsModule = await import('../../lib/projects.ts')
  ;({ GET: pull } = await import('../../app/api/downstream/v1/events/route.ts'))
  ;({ signProjectEvent } = await import('../../lib/project-event-format.ts'))
  await database.client.query(`INSERT INTO "user" ("id", "name", "email") VALUES ('admin', 'Admin', 'admin'), ('buyer', 'Buyer', 'buyer'), ('unlinked', 'Unlinked', 'unlinked')`)
  await database.client.query(`INSERT INTO "account" ("id", "accountId", "providerId", "userId") VALUES ('a', 'sub-1', 'profilehub', 'buyer')`)
})
after(() => database?.drop())

beforeEach(async () => {
  const project = await projectsModule.saveProject({ actorId: 'admin', value: { code: `p-${randomUUID().slice(0, 8)}`, name: 'Shop', webhookUrl: 'https://shop.example/hook', enabled: true } })
  projectId = project!.id
  credentials = (await projectsModule.issueProjectCredentials(projectId, 'admin'))!
  await database.client.query(`INSERT INTO "skus" ("id", "code", "name", "kind", "projectId", "externalProduct", "durationValue", "durationUnit") VALUES ($1, $1, 'Hosting', 'external', $1, 'hosting-basic', 3, 'month')`, [projectId])
})

const buyer = { issuer: 'https://id.example', subject: 'sub-1' }
const purchase = (grantId: string = randomUUID(), orderId: string | null = null) =>
  db.transaction((tx) => events.recordPurchaseCompleted(tx, { grantId, skuId: projectId, projectId, product: 'hosting-basic', orderId, months: 3, buyer }))
const pullEvents = async (query = '', token = credentials.token) => {
  const response = await pull(new Request(`https://hub.example/api/downstream/v1/events${query}`, { headers: { authorization: `Bearer ${token}` } }))
  return { status: response.status, body: await response.json() }
}
const stored = async (id: string) => (await database.client.query('SELECT * FROM "project_events" WHERE "id" = $1', [id])).rows[0]

test('a buyer is identified by ProfileHub issuer and subject', async () => {
  assert.deepEqual(await db.transaction((tx) => events.findProjectBuyer(tx, 'buyer')), buyer)
  assert.equal(await db.transaction((tx) => events.findProjectBuyer(tx, 'unlinked')), null)
})

test('an event carries the order, the project product and the months bought', async () => {
  await database.client.query(`INSERT INTO "orders" ("id", "providerId", "externalOrderId", "amount") VALUES ($1, 'psp-afdian', $1, '30')`, [projectId])
  await purchase('grant-1', projectId)
  const { body } = await pullEvents()
  assert.equal(body.events.length, 1)
  assert.deepEqual(body.events[0].data, { grantId: 'grant-1', orderId: projectId, externalOrderId: projectId, provider: 'afdian', product: 'hosting-basic', skuCode: projectId, months: 3, amount: '30.00', currency: 'CNY', buyer })
})

test('a reader never sees a later event before an earlier one is committed', async () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  let recorded!: () => void
  const firstRecorded = new Promise<void>((resolve) => { recorded = resolve })
  const first = db.transaction(async (tx) => {
    await events.recordPurchaseCompleted(tx, { grantId: 'slow', skuId: projectId, projectId, product: 'hosting-basic', orderId: null, months: 3, buyer })
    recorded()
    await held
  })
  await firstRecorded
  const second = purchase('fast')
  await new Promise((resolve) => setTimeout(resolve, 150))
  assert.deepEqual((await pullEvents()).body, { events: [], nextCursor: 0, hasMore: false })
  release()
  await Promise.all([first, second])
  assert.deepEqual((await pullEvents()).body.events.map((event: { sequence: number; data: { grantId: string } }) => [event.sequence, event.data.grantId]), [[1, 'slow'], [2, 'fast']])
})

test('a code delivers the product it was sold as, even after its SKU changed', async () => {
  const other = await projectsModule.saveProject({ actorId: 'admin', value: { code: `o-${randomUUID().slice(0, 8)}`, name: 'Other', webhookUrl: null, enabled: true } })
  await database.client.query(`UPDATE "skus" SET "projectId" = $2, "externalProduct" = 'premium' WHERE "id" = $1`, [projectId, other!.id])
  await purchase('sold-before')
  const { body } = await pullEvents()
  assert.deepEqual(body.events.map((event: { data: { grantId: string; product: string } }) => [event.data.grantId, event.data.product]), [['sold-before', 'hosting-basic']])
})

test('a project product code must record its project and product', async () => {
  const insert = (project: string | null, product: string | null) => database.client.query(`INSERT INTO "redeem_codes" ("id", "code", "kind", "durationValue", "durationUnit", "skuId", "projectId", "externalProduct") VALUES ($1, $1, 'external', 3, 'month', $2, $3, $4)`, [randomUUID(), projectId, project, product])
  await assert.rejects(insert(null, 'hosting-basic'), /redeem_codes_payload_valid/)
  await assert.rejects(insert(projectId, null), /redeem_codes_payload_valid/)
  await insert(projectId, 'hosting-basic')
})

test('a disabled project takes no new purchases but still learns about revocations', async () => {
  const { id } = await purchase('before')
  await database.client.query('UPDATE "projects" SET "enabled" = false WHERE "id" = $1', [projectId])
  await assert.rejects(purchase('after'), events.ProjectDisabledError)
  await events.revokePurchase({ projectId, eventId: id, actorId: 'admin' })
  await database.client.query('UPDATE "projects" SET "enabled" = true WHERE "id" = $1', [projectId])
  assert.deepEqual((await pullEvents()).body.events.map((event: { sequence: number; type: string }) => [event.sequence, event.type]), [[1, 'purchase.completed'], [2, 'purchase.revoked']])
})

test('a rolled back purchase leaves no event and no gap', async () => {
  await assert.rejects(db.transaction(async (tx) => {
    await events.recordPurchaseCompleted(tx, { grantId: 'lost', skuId: projectId, projectId, product: 'hosting-basic', orderId: null, months: 3, buyer })
    throw new Error('rollback')
  }), /rollback/)
  await purchase()
  assert.deepEqual((await pullEvents()).body.events.map((event: { sequence: number }) => event.sequence), [1])
})

test('pulling pages through events of the calling project only', async () => {
  for (let index = 0; index < 5; index += 1) await purchase()
  const other = await projectsModule.saveProject({ actorId: 'admin', value: { code: `o-${randomUUID().slice(0, 8)}`, name: 'Other', webhookUrl: null, enabled: true } })
  const otherCredentials = (await projectsModule.issueProjectCredentials(other!.id, 'admin'))!
  const first = (await pullEvents('?limit=2')).body
  assert.deepEqual([first.events.length, first.nextCursor, first.hasMore], [2, 2, true])
  const rest = (await pullEvents(`?after=${first.nextCursor}`)).body
  assert.deepEqual([rest.events.length, rest.nextCursor, rest.hasMore], [3, 5, false])
  assert.equal((await pullEvents('', otherCredentials.token)).body.events.length, 0)
  assert.equal((await pullEvents('?after=x')).status, 400)
  assert.equal((await pullEvents('', 'ahp_wrong')).status, 401)
})

const ageReplaced = (hours: number) => database.client.query(`UPDATE "project_replaced_credentials" SET "expiresAt" = "expiresAt" - make_interval(hours => $2) WHERE "projectId" = $1`, [projectId, hours])
const replacedOf = async () => (await projectsModule.listProjects()).find((project) => project.id === projectId)!.replacedCredentials

test('replaced tokens keep working for a day, each for its own', async () => {
  await purchase()
  const second = (await projectsModule.issueProjectCredentials(projectId, 'admin'))!
  await ageReplaced(23)
  const third = (await projectsModule.issueProjectCredentials(projectId, 'admin'))!
  for (const { token } of [credentials, second, third]) assert.equal((await pullEvents('', token)).body.events.length, 1)
  const listed = await replacedOf()
  assert.deepEqual(listed.map((item) => item.tokenPrefix), [second.project.tokenPrefix, credentials.token.slice(0, 12) + '…'])
  assert.doesNotMatch(JSON.stringify(listed), new RegExp(credentials.token))

  await ageReplaced(2)
  assert.deepEqual([(await pullEvents()).status, (await pullEvents('', second.token)).status, (await pullEvents('', third.token)).status], [401, 200, 200])
  await database.client.query('UPDATE "projects" SET "enabled" = false WHERE "id" = $1', [projectId])
  assert.equal((await pullEvents('', second.token)).status, 401, 'a disabled project')
})

test('replaced credentials can be stopped at once', async () => {
  const current = (await projectsModule.issueProjectCredentials(projectId, 'admin'))!
  assert.deepEqual(await projectsModule.revokeReplacedCredentials(projectId, 'admin'), { revoked: 1 })
  assert.deepEqual([(await pullEvents()).status, (await pullEvents('', current.token)).status], [401, 200])
  assert.deepEqual(await replacedOf(), [])
  assert.equal(await projectsModule.revokeReplacedCredentials('missing', 'admin'), null)
})

test('replacing leaked credentials stops every earlier pair', async () => {
  const second = (await projectsModule.issueProjectCredentials(projectId, 'admin'))!
  const third = (await projectsModule.issueProjectCredentials(projectId, 'admin', { leaked: true }))!
  assert.deepEqual([(await pullEvents()).status, (await pullEvents('', second.token)).status, (await pullEvents('', third.token)).status], [401, 401, 200])
  assert.deepEqual(await replacedOf(), [])
  assert.equal((await projectsModule.readSigningSecrets(projectId)).length, 1)
})

test('one delivery tries at most the two latest replaced secrets', async () => {
  for (let index = 0; index < 5; index += 1) await projectsModule.issueProjectCredentials(projectId, 'admin')
  assert.equal((await replacedOf()).length, 5)
  const { id } = await purchase()
  let sent = 0
  await events.dispatchProjectEvents({ ids: [id] }, (async () => { sent += 1; return new Response(null, { status: 401 }) }) as unknown as typeof fetch)
  assert.equal(sent, 3)
})

test('a receiver verifies with either secret until the overlap ends', async () => {
  const receiver = (secret: string, accepted = 204) => {
    const statuses: number[] = []
    const send = (async (input: string, init: RequestInit) => {
      const request = new Request(input, init)
      const id = request.headers.get('x-accesshub-event-id')!
      const valid = request.headers.get('x-accesshub-signature') === signProjectEvent(secret, id, Number(request.headers.get('x-accesshub-timestamp')), await request.text())
      statuses.push(valid ? accepted : 401)
      return new Response(null, { status: statuses.at(-1) })
    }) as typeof fetch
    return { statuses, send }
  }
  const deliver = async (secret: string, accepted?: number) => {
    const { id } = await purchase()
    const { statuses, send } = receiver(secret, accepted)
    await events.dispatchProjectEvents({ ids: [id] }, send)
    const { deliveryStatus, deliveryAttempts, lastError } = await stored(id)
    return { statuses, deliveryStatus, deliveryAttempts, lastError }
  }
  const current = (await projectsModule.issueProjectCredentials(projectId, 'admin'))!
  assert.deepEqual(await deliver(current.signingSecret), { statuses: [204], deliveryStatus: 'delivered', deliveryAttempts: 1, lastError: null })
  assert.deepEqual(await deliver(credentials.signingSecret), { statuses: [401, 204], deliveryStatus: 'delivered', deliveryAttempts: 1, lastError: null })
  assert.deepEqual(await deliver(current.signingSecret, 500), { statuses: [500], deliveryStatus: 'pending', deliveryAttempts: 1, lastError: '项目返回 HTTP 500' })
  await ageReplaced(25)
  assert.deepEqual(await deliver(credentials.signingSecret), { statuses: [401], deliveryStatus: 'pending', deliveryAttempts: 1, lastError: '项目返回 HTTP 401' })
})

test('delivery is signed, and only one of several dispatchers sends it', async () => {
  const { id } = await purchase()
  const requests: Request[] = []
  const send = (async (input: string, init: RequestInit) => { requests.push(new Request(input, init)); return new Response(null, { status: 204 }) }) as typeof fetch
  await Promise.all([1, 2, 3].map(() => events.dispatchProjectEvents({ ids: [id] }, send)))
  assert.equal(requests.length, 1)
  const body = await requests[0].text()
  assert.equal(requests[0].headers.get('x-accesshub-signature'), signProjectEvent(credentials.signingSecret, id, Number(requests[0].headers.get('x-accesshub-timestamp')), body))
  assert.deepEqual(JSON.parse(body), (await pullEvents()).body.events[0])
  assert.equal((await stored(id)).deliveryStatus, 'delivered')
})

test('a failing receiver is retried with backoff, then parked until an administrator retries', async () => {
  const { id } = await purchase()
  const fail = (async () => new Response('no', { status: 500 })) as typeof fetch
  await events.dispatchProjectEvents({ ids: [id] }, fail)
  let row = await stored(id)
  assert.equal(row.deliveryStatus, 'pending')
  assert.match(row.lastError, /500/)
  assert.deepEqual(await events.dispatchProjectEvents({ ids: [id] }, fail), { delivered: 0, failed: 0 }, 'not due yet')
  await database.client.query(`UPDATE "project_events" SET "nextAttemptAt" = '2020-01-01', "deliveryAttempts" = $2 WHERE "id" = $1`, [id, events.MAX_DELIVERY_ATTEMPTS - 1])
  await events.dispatchProjectEvents({ ids: [id] }, fail)
  row = await stored(id)
  assert.deepEqual([row.deliveryStatus, row.nextAttemptAt], ['failed', null])
  await events.retryProjectEvent({ projectId, eventId: id })
  await events.dispatchProjectEvents({ ids: [id] }, (async () => new Response()) as typeof fetch)
  assert.equal((await stored(id)).deliveryStatus, 'delivered')
})

test('a purchase is revoked once, under the same grant', async () => {
  const { id } = await purchase('grant-r')
  const results = await Promise.allSettled([1, 2].map(() => events.revokePurchase({ projectId, eventId: id, actorId: 'admin' })))
  assert.deepEqual(results.map((result) => result.status).sort(), ['fulfilled', 'rejected'])
  const { body } = await pullEvents()
  assert.deepEqual(body.events.map((event: { type: string; data: { grantId: string } }) => [event.type, event.data.grantId]), [['purchase.completed', 'grant-r'], ['purchase.revoked', 'grant-r']])
  await assert.rejects(events.revokePurchase({ projectId, eventId: body.events[1].id, actorId: 'admin' }), /不存在/)
})
