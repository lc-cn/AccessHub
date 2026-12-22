import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, mock, test } from 'node:test'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let provider: Server
let roles: typeof import('../../lib/admin-role.ts')
let permissions: typeof import('../../lib/permissions.ts')
let lists: typeof import('../../lib/admin-lists.ts')
let db: typeof import('../../lib/db/index.ts').db

/** An unsigned stand-in for ProfileHub's access token; the hub below knows which ones it issued. */
const jwt = (claims: object) => `${[{ alg: 'RS256' }, claims].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.')}.c2ln`
/** What ProfileHub knows. A refresh token is `refresh:<subject>:<number>` and works once. */
const hub = { down: false, roleCodes: {} as Record<string, string[] | undefined>, access: new Set<string>(), refresh: new Set<string>(), reused: 0, requests: [] as string[], issued: 0 }
const issue = (kind: 'access' | 'refresh', subject: string, aud = 'accesshub') => {
  const jti = `${kind}:${subject}:${hub.issued += 1}`
  const token = kind === 'access' ? jwt({ sub: subject, aud, jti }) : jti
  hub[kind].add(token)
  return token
}

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  provider = createServer(async (request, response) => {
    hub.requests.push(request.url!)
    let body = ''
    for await (const chunk of request) body += chunk
    const reply = (status: number, value: object) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)) }
    if (hub.down) return reply(503, {})
    if (request.url === '/oauth/userinfo') {
      const token = request.headers.authorization!.slice('Bearer '.length)
      if (!hub.access.has(token)) return reply(401, { error: 'invalid_token' })
      const { sub } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as { sub: string }
      return reply(200, { sub, ...(hub.roleCodes[sub] ? { role_codes: hub.roleCodes[sub], roles: ['admin'] } : {}) })
    }
    const form = new URLSearchParams(body)
    assert.equal(form.get('client_id'), 'accesshub')
    assert.equal(form.get('client_secret'), 'secret')
    const token = form.get('refresh_token')!
    if (!hub.refresh.delete(token)) { hub.reused += 1; return reply(400, { error: 'invalid_grant' }) }
    const sub = token.split(':')[1]
    reply(200, { access_token: issue('access', sub), refresh_token: issue('refresh', sub), expires_in: 900 })
  })
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve))
  Object.assign(process.env, {
    DATABASE_URL: database.url,
    PROFILEHUB_ISSUER_URL: `http://127.0.0.1:${(provider.address() as AddressInfo).port}`,
    PROFILEHUB_CLIENT_ID: 'accesshub', PROFILEHUB_CLIENT_SECRET: 'secret', PROFILEHUB_ADMIN_ROLE: 'admin',
  })
  roles = await import('../../lib/admin-role.ts')
  permissions = await import('../../lib/permissions.ts')
  lists = await import('../../lib/admin-lists.ts')
  ;({ db } = await import('../../lib/db/index.ts'))
  mock.method(console, 'error', () => {})
})
after(async () => { provider?.close(); await database?.drop() })
beforeEach(() => { process.env.PROFILEHUB_ADMIN_ROLE = 'admin'; Object.assign(hub, { down: false, reused: 0, requests: [] }) })

type Options = { codes?: string[]; localRole?: string; checkedMinutesAgo?: number; stored?: string[]; accessExpired?: boolean }
async function createUser({ codes, localRole = 'user', checkedMinutesAgo, stored, accessExpired }: Options = {}) {
  const id = randomUUID()
  hub.roleCodes[id] = codes
  await database.client.query('INSERT INTO "user" ("id", "name", "email", "role") VALUES ($1, $1, $2, $3)', [id, `${id}@example.com`, localRole])
  await database.client.query(`INSERT INTO "account" ("id", "accountId", "providerId", "userId", "accessToken", "refreshToken", "accessTokenExpiresAt", "roleCodes", "rolesCheckedAt")
    VALUES ($1, $1, 'profilehub', $1, $2, $3, (now() AT TIME ZONE 'UTC') + $4::interval, $5, (now() AT TIME ZONE 'UTC') - make_interval(mins => $6::int))`,
  [id, issue('access', id), issue('refresh', id), accessExpired ? '-1 minute' : '10 minutes', stored ? JSON.stringify(stored) : null, checkedMinutesAgo ?? null])
  return id
}
const state = (id: string) => roles.readAdminState(db, id)
const row = async (id: string) => (await database.client.query('SELECT * FROM "account" WHERE "id" = $1', [id])).rows[0]

test('the role code decides, not the local role or the name of a role', async () => {
  assert.equal(await state(await createUser({ codes: ['admin', 'other'] })), 'admin')
  assert.equal(await state(await createUser({ codes: ['administrator'], localRole: 'admin' })), 'denied')
  assert.equal(await state(await createUser({ codes: [], localRole: 'admin' })), 'denied')
  const unlinked = randomUUID()
  await database.client.query(`INSERT INTO "user" ("id", "name", "email", "role") VALUES ($1, $1, $1, 'admin')`, [unlinked])
  assert.equal(await state(unlinked), 'denied')
})

test('without the setting the local role still decides and ProfileHub is not asked', async () => {
  process.env.PROFILEHUB_ADMIN_ROLE = ''
  assert.equal(await state(await createUser({ codes: [], localRole: 'admin' })), 'admin')
  assert.equal(await state(await createUser({ codes: ['admin'] })), 'denied')
  assert.deepEqual(hub.requests, [])
})

test('an answer is used for a minute, then a role taken away stops working', async () => {
  const id = await createUser({ codes: ['admin'] })
  assert.equal(await state(id), 'admin')
  hub.roleCodes[id] = []
  assert.equal(await state(id), 'admin')
  assert.equal(hub.requests.length, 1)
  await database.client.query(`UPDATE "account" SET "rolesCheckedAt" = "rolesCheckedAt" - interval '2 minutes' WHERE "id" = $1`, [id])
  assert.equal((await permissions.resolveUserPermissions(db, id)).all, false)
  assert.equal(await state(id), 'denied')
})

test('tokens from before roles were asked for need a new sign-in', async () => {
  const id = await createUser({ localRole: 'admin' })
  assert.equal(await state(id), 'sign_in_again')
  assert.equal((await row(id)).roleCodes, null)
  hub.roleCodes[id] = ['admin']
  await roles.refreshRolesAfterSignIn(id)
  assert.equal(await state(id), 'admin', 'a sign-in does not wait for the earlier answer to age')
})

test('concurrent requests renew an expired token once', async () => {
  const id = await createUser({ codes: ['admin'], accessExpired: true })
  const before = await row(id)
  assert.deepEqual(await Promise.all([state(id), state(id), state(id), state(id)]), ['admin', 'admin', 'admin', 'admin'])
  assert.equal(hub.reused, 0)
  assert.equal(hub.requests.filter((path) => path === '/oauth/token').length, 1)
  const renewed = await row(id)
  assert.notEqual(renewed.refreshToken, before.refreshToken)
  assert.ok(hub.refresh.has(renewed.refreshToken) && hub.access.has(renewed.accessToken))
})

test('a refused refresh token ends the role', async () => {
  const id = await createUser({ codes: ['admin'], stored: ['admin'], checkedMinutesAgo: 5, accessExpired: true })
  hub.refresh.clear()
  assert.equal(await state(id), 'sign_in_again')
  assert.equal((await permissions.resolveUserPermissions(db, id)).all, false)
})

test('a token that is not for AccessHub or not for this user says nothing about the role', async () => {
  for (const token of [(id: string) => issue('access', id, 'another-app'), () => issue('access', randomUUID()), () => 'not a token\n']) {
    const id = await createUser({ codes: ['admin'] })
    await database.client.query(`UPDATE "account" SET "accessToken" = $2, "refreshToken" = NULL WHERE "id" = $1`, [id, token(id)])
    assert.equal(await state(id), 'sign_in_again')
    assert.equal((await row(id)).roleCodes, null)
  }
  assert.equal(await state(await createUser({ codes: ['admin'] })), 'admin', 'nobody else has to wait because of it')
})

test('API calls ask about known administrators only', async () => {
  const user = await createUser({ codes: ['admin'], stored: [], checkedMinutesAgo: 5 })
  assert.equal((await permissions.resolveUserPermissions(db, user)).all, false)
  assert.deepEqual(hub.requests, [])
  const admin = await createUser({ codes: ['admin'], stored: ['admin'], checkedMinutesAgo: 5 })
  assert.equal((await permissions.resolveUserPermissions(db, admin)).all, true)
  assert.deepEqual(hub.requests, ['/oauth/userinfo'])
})

test('a disabled account is never an administrator', async () => {
  const id = await createUser({ codes: ['admin'], stored: ['admin'], checkedMinutesAgo: 0 })
  await database.client.query(`UPDATE "account" SET "disabledAt" = now() WHERE "id" = $1`, [id])
  assert.equal(await state(id), 'denied')
  assert.equal((await permissions.resolveUserPermissions(db, id)).all, false)
})

test('the user list shows and filters by the role that applies', async () => {
  const admin = await createUser({ stored: ['admin'], checkedMinutesAgo: 0 })
  const user = await createUser({ stored: [], checkedMinutesAgo: 0, localRole: 'admin' })
  const read = (id: string, status: string) => lists.readAdminList(db, 'users', { q: id, status, plan: '', sku: '', sort: '', page: 1 }) as Promise<{ items: Array<{ id: string; role: string }>; counts: Record<string, number> }>
  assert.deepEqual((await read(admin, 'admin')).items.map(({ id, role }) => [id, role]), [[admin, 'admin']])
  assert.equal((await read(user, 'admin')).items.length, 0)
  assert.equal((await read(user, '')).items[0].role, 'user')
  assert.equal((await read(admin, '')).counts.admin, 1)
  process.env.PROFILEHUB_ADMIN_ROLE = ''
  assert.equal((await read(user, 'admin')).items.length, 1)
})

// Last: after a failure the module does not ask again for a while.
test('while ProfileHub is down a confirmed administrator keeps working for an hour', async () => {
  const recent = await createUser({ codes: ['admin'], stored: ['admin'], checkedMinutesAgo: 30 })
  const old = await createUser({ codes: ['admin'], stored: ['admin'], checkedMinutesAgo: 61 })
  const denied = await createUser({ codes: ['admin'], stored: [], checkedMinutesAgo: 30 })
  hub.down = true
  assert.equal(await state(recent), 'admin')
  assert.equal(await state(old), 'unavailable')
  assert.equal(await state(denied), 'denied')
  assert.equal((await permissions.resolveUserPermissions(db, old)).all, false)
  assert.equal(hub.requests.length, 1, 'later requests do not wait for it again')
})
