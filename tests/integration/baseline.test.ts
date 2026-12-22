import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { after, before, test } from 'node:test'
import { createTestSchema, readCatalog, ROOT, runDbInit, runDbMigrate, type TestSchema } from './database.ts'
import { schemaStatements } from './schema-ddl.ts'

const created: TestSchema[] = []
async function testSchema() {
  const schema = await createTestSchema()
  created.push(schema)
  return schema
}

async function migrationFiles() {
  return (await readdir(new URL('drizzle/', ROOT))).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()
}

let baseline: TestSchema
before(async () => {
  baseline = await testSchema()
  const result = await runDbInit(baseline.url)
  assert.equal(result.code, 0, result.stderr)
})
after(async () => {
  for (const schema of created) await schema.drop()
})

/**
 * Differences that already exist between the migrated database and schema.ts.
 * The baseline follows the migrations, so a fresh database behaves like an
 * upgraded one. Remove an entry once a migration or schema.ts resolves it;
 * a stale entry fails the test as well.
 */
const KNOWN_DIFFERENCES = {
  columns: {
    'orders.externalOrderId': { schema: 'text', database: 'text NOT NULL' },
    'orders.providerId': { schema: 'text', database: "text NOT NULL DEFAULT 'psp-afdian'::text" },
    'provider_offer_mappings.providerId': { schema: 'text NOT NULL', database: "text NOT NULL DEFAULT 'psp-afdian'::text" },
  },
  indexes: {
    commerce_dead_letters_status_idx: {
      schema: 'CREATE INDEX commerce_dead_letters_status_idx ON commerce_dead_letters USING btree (status, "failedAt")',
      database: 'CREATE INDEX commerce_dead_letters_status_idx ON commerce_dead_letters USING btree (status, "failedAt" DESC)',
    },
    orders_provider_external_unique: {
      schema: 'CREATE UNIQUE INDEX orders_provider_external_unique ON orders USING btree ("providerId", "externalOrderId")',
      database: 'CREATE UNIQUE INDEX orders_provider_external_unique ON orders USING btree ("providerId", "externalOrderId") WHERE ("externalOrderId" IS NOT NULL)',
    },
  },
}

/** Indexes that are created by migrations but not declared in schema.ts. */
const DATABASE_ONLY_INDEXES = [
  'activity_logs_created_idx',
  'api_usage_user_plan_date_idx',
  'credit_grants_user_expiry_idx',
  'orders_created_idx',
  'payments_order_idx',
  'provider_events_created_idx',
  'provider_offer_mappings_enabled_idx',
  'redeem_codes_order_idx',
  'subscription_events_subscription_idx',
  'subscription_plans_name_unique',
  'subscription_plans_rank_unique',
  'subscription_plans_single_default_unique',
]

function differences(schema: Record<string, string>, database: Record<string, string>) {
  return Object.fromEntries([...new Set([...Object.keys(schema), ...Object.keys(database)])].sort()
    .filter((key) => schema[key] !== database[key])
    .map((key) => [key, { schema: schema[key], database: database[key] }]))
}

test('baseline matches lib/db/schema.ts', async () => {
  const declared = await testSchema()
  for (const statement of schemaStatements()) await declared.client.query(statement)
  const [expected, actual] = await Promise.all([readCatalog(declared), readCatalog(baseline)])

  assert.ok(Object.keys(expected.columns).length > 0)
  assert.deepEqual(differences(expected.columns, actual.columns), KNOWN_DIFFERENCES.columns)
  const databaseOnly = Object.fromEntries(DATABASE_ONLY_INDEXES.map((name) => [name, { schema: undefined, database: actual.indexes[name] }]))
  for (const name of DATABASE_ONLY_INDEXES) assert.ok(actual.indexes[name], `baseline is missing index ${name}`)
  assert.deepEqual(differences(expected.indexes, actual.indexes), { ...KNOWN_DIFFERENCES.indexes, ...databaseOnly })
})

/** A schema as deployments had it before migrations were recorded, or up to a later file. */
async function legacySchema(through = '0023') {
  const target = await testSchema()
  await target.client.query(await readFile(new URL('legacy-schema.sql', import.meta.url), 'utf8'))
  for (const file of (await migrationFiles()).filter((name) => name.slice(0, 4) <= through)) {
    await target.client.query(await readFile(new URL(`drizzle/${file}`, ROOT), 'utf8')).catch((error) => {
      throw new Error(`${file}: ${error.message}`)
    })
  }
  return target
}

test('baseline equals the result of every incremental migration', async () => {
  const files = await migrationFiles()
  const sql = await readFile(new URL('drizzle/baseline/schema.sql', ROOT), 'utf8')
  assert.equal(/^-- baseline-through: (\S+)$/m.exec(sql)?.[1], files.at(-1), 'a migration was added without updating drizzle/baseline/schema.sql')

  const migrated = await legacySchema()
  const migration = await runDbMigrate(migrated.url)
  assert.equal(migration.code, 0, migration.stderr)
  const [expected, actual] = await Promise.all([readCatalog(migrated), readCatalog(baseline)])
  assert.deepEqual(actual.columns, expected.columns)
  assert.deepEqual(actual.indexes, expected.indexes)
  assert.deepEqual(actual.constraints, expected.constraints)

  // Seed rows: any row the migrations leave behind in an empty database.
  const tables = [...new Set(Object.keys(expected.columns).map((key) => key.split('.')[0]))]
  for (const table of tables) {
    const query = `SELECT to_jsonb(t) - 'createdAt' - 'updatedAt' AS row FROM "${table}" t ORDER BY 1`
    const [left, right] = await Promise.all([migrated.client.query(query), baseline.client.query(query)])
    assert.deepEqual(right.rows, left.rows, `seed rows differ in ${table}`)
  }
})

test('baseline creates only validated constraints', async () => {
  assert.deepEqual((await readCatalog(baseline)).unvalidated, [])
})

test('db:init refuses a schema that already has a table and leaves it untouched', async () => {
  const target = await testSchema()
  await target.client.query('CREATE TABLE "existing" ("id" integer); INSERT INTO "existing" VALUES (7)')
  const result = await runDbInit(target.url)
  assert.equal(result.code, 1)
  assert.match(result.stderr, /拒绝执行/)
  assert.deepEqual(Object.keys((await readCatalog(target)).columns), ['existing.id'])
  assert.deepEqual((await target.client.query('SELECT "id" FROM "existing"')).rows, [{ id: 7 }])
})

test('db:init rolls everything back when a statement fails', async () => {
  const target = await testSchema()
  // A view is not a table, so the guard passes and the baseline hits the name clash midway.
  await target.client.query('CREATE VIEW "service_apis" AS SELECT 1 AS "id"')
  const result = await runDbInit(target.url)
  assert.equal(result.code, 1)
  assert.match(result.stderr, /已回滚/)
  assert.deepEqual((await readCatalog(target)).columns, {})
})

test('concurrent db:init runs initialise the schema exactly once', async () => {
  const target = await testSchema()
  const results = await Promise.all([runDbInit(target.url), runDbInit(target.url)])
  assert.deepEqual(results.map((result) => result.code).sort(), [0, 1])
  assert.match(results.find((result) => result.code === 1)!.stderr, /拒绝执行/)
})

test('db:migrate applies pending files once, also when started twice', async () => {
  const files = await migrationFiles()
  const target = await legacySchema()
  const status = await runDbMigrate(target.url, '--status')
  assert.match(status.stdout, /待执行：0024_/)
  assert.equal((await target.client.query("SELECT to_regclass('schema_migrations') AS history")).rows[0].history, null, '--status changes nothing')
  const results = await Promise.all([runDbMigrate(target.url), runDbMigrate(target.url)])
  assert.deepEqual(results.map((result) => result.code), [0, 0], results.map((result) => result.stderr).join())
  const { rows } = await target.client.query('SELECT "name" FROM "schema_migrations" ORDER BY "name" COLLATE "C"')
  assert.deepEqual(rows.map((row) => row.name), files.filter((name) => name >= '0023'))
  assert.match((await runDbMigrate(target.url)).stdout, /没有待执行的迁移/)
})

test('db:migrate has nothing to do after db:init', async () => {
  const target = await testSchema()
  assert.equal((await runDbInit(target.url)).code, 0)
  assert.match((await runDbMigrate(target.url)).stdout, /没有待执行的迁移/)
})

test('db:migrate refuses empty and outdated schemas', async () => {
  const [empty, outdated] = await Promise.all([testSchema(), legacySchema('0022')])
  const results = await Promise.all([empty, outdated].map((target) => runDbMigrate(target.url)))
  assert.deepEqual(results.map((result) => result.code), [1, 1])
  assert.match(results[0].stderr, /db:init/)
  assert.match(results[1].stderr, /手动执行到/)
})

test('db:migrate rolls back a failing file, and a file applied by hand can be declared', async () => {
  const files = await migrationFiles()
  const target = await legacySchema('9999')
  const failed = await runDbMigrate(target.url)
  assert.equal(failed.code, 1)
  assert.match(failed.stderr, /0024_.*已回滚/)
  assert.equal((await target.client.query("SELECT to_regclass('schema_migrations') AS history")).rows[0].history, null)
  const declared = await runDbMigrate(target.url, `--applied-through=${files.at(-1)}`)
  assert.equal(declared.code, 0, declared.stderr)
})

test('db:init and db:migrate never print credentials', async () => {
  const secret = 'do-not-print-this'
  for (const url of [`postgresql://someone:${secret}@127.0.0.1:1/accesshub`, `postgresql://someone:${secret}@[bad/accesshub`]) {
    for (const result of await Promise.all([runDbInit(url), runDbMigrate(url)])) {
      assert.equal(result.code, 1)
      assert.doesNotMatch(result.stdout + result.stderr, new RegExp(`${secret}|someone`))
    }
  }
})
