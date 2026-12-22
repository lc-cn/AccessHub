import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { sql } from 'drizzle-orm'
import { createTestSchema, runDbInit, type TestSchema } from './database.ts'

let database: TestSchema
let lib: typeof import('../../lib/db/index.ts')

before(async () => {
  database = await createTestSchema()
  const result = await runDbInit(database.url)
  assert.equal(result.code, 0, result.stderr)
  process.env.DATABASE_URL = database.url
  lib = await import('../../lib/db/index.ts')
  // The Worker build removes class names, which Drizzle also looks at.
  Object.defineProperty(lib.pool.constructor, 'name', { value: '' })
})
after(() => database?.drop())

const planIds = async () => (await lib.db.execute<{ id: string }>(sql`select "id" from "subscription_plans" where "id" = 'tx'`)).rows

test('a transaction keeps its own connection and rolls back as a whole', async () => {
  await assert.rejects(lib.db.transaction(async (tx) => {
    await tx.execute(sql`insert into "subscription_plans" ("id", "name", "rank") values ('tx', 'Tx', 1)`)
    assert.deepEqual(await planIds(), [], 'other connections do not see uncommitted rows')
    throw new Error('stop')
  }), /stop/)
  assert.deepEqual(await planIds(), [])
})
