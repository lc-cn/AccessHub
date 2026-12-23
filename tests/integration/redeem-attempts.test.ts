import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let attempts: typeof import('../../lib/redeem-attempts.ts')

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  process.env.DATABASE_URL = database.url
  attempts = await import('../../lib/redeem-attempts.ts')
  await database.client.query(`INSERT INTO "user" ("id", "name", "email") VALUES ('guesser', 'Guesser', 'guesser'), ('other', 'Other', 'other')`)
})
after(() => database?.drop())
beforeEach(() => database.client.query('DELETE FROM "redeem_attempts"'))

const start = new Date('2026-12-23T00:00:00.000Z')
const later = (minutes: number) => new Date(start.getTime() + minutes * 60_000)
const allowed = async (userId: string, now = start) => (await attempts.limitRedeemMisses(userId, now)).ok

test('parallel wrong codes stay within the limit, and only for that account', async () => {
  const results = await Promise.all(Array.from({ length: 40 }, () => allowed('guesser')))
  assert.equal(results.filter(Boolean).length, attempts.MAX_REDEEM_MISSES)
  assert.equal(await allowed('other'), true)
})

test('codes that exist do not count', async () => {
  for (let index = 0; index < attempts.MAX_REDEEM_MISSES * 3; index += 1) {
    const attempt = await attempts.limitRedeemMisses('guesser', start)
    assert.ok(attempt.ok, String(index))
    await attempt.release()
  }
})

test('giving back an attempt from an earlier window adds none to the current one', async () => {
  const old = await attempts.limitRedeemMisses('guesser', start)
  assert.ok(old.ok)
  assert.equal(await allowed('guesser', later(15)), true)
  await old.release()
  assert.equal((await database.client.query(`SELECT "misses" FROM "redeem_attempts" WHERE "userId" = 'guesser'`)).rows[0].misses, 1)
})

test('a refused account learns when to try again, and refusals do not extend the wait', async () => {
  for (let index = 0; index < attempts.MAX_REDEEM_MISSES; index += 1) await allowed('guesser')
  const refused = await attempts.limitRedeemMisses('guesser', later(5.5))
  assert.ok(!refused.ok)
  assert.deepEqual([refused.response.status, refused.response.headers.get('retry-after')], [429, String(9.5 * 60)])
  const body = await refused.response.json()
  assert.equal(body.code, 'too_many_attempts')
  assert.match(body.error, /10 分钟后/)
  assert.equal(await allowed('guesser', later(14.9)), false)
  assert.equal(await allowed('guesser', later(15)), true)
  assert.equal((await database.client.query(`SELECT "misses" FROM "redeem_attempts" WHERE "userId" = 'guesser'`)).rows[0].misses, 1)
})
