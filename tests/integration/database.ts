import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'

export const ROOT = new URL('../../', import.meta.url)

export type TestSchema = { name: string; url: string; client: Client; drop(): Promise<void> }

/**
 * Every test works in its own randomly named schema, selected through the
 * connection string, and drops only that schema. Existing objects in the test
 * database are never touched.
 */
export async function createTestSchema(): Promise<TestSchema> {
  const base = process.env.TEST_DATABASE_URL
  if (!base) throw new Error('TEST_DATABASE_URL is required for integration tests; use a disposable database')
  const name = `accesshub_test_${randomBytes(6).toString('hex')}`
  const url = new URL(base)
  url.searchParams.set('options', `-c search_path=${name}`)
  const client = new Client({ connectionString: url.href })
  await client.connect()
  await client.query(`CREATE SCHEMA "${name}"`)
  return {
    name,
    url: url.href,
    client,
    async drop() {
      try {
        await client.query('SET client_min_messages = warning')
        await client.query(`DROP SCHEMA "${name}" CASCADE`)
      } finally {
        await client.end()
      }
    },
  }
}

type ScriptResult = { code: number | null; stdout: string; stderr: string }
export const runDbInit = (url: string) => runScript('scripts/db-init.mjs', url)
export const runDbMigrate = (url: string, ...args: string[]) => runScript('scripts/db-migrate.mjs', url, args)

function runScript(script: string, url: string, args: string[] = []): Promise<ScriptResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL(script, ROOT)), ...args], {
      env: { ...process.env, DATABASE_URL: url, NODE_OPTIONS: '' },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

export type Catalog = {
  columns: Record<string, string>
  indexes: Record<string, string>
  constraints: Record<string, string>
  unvalidated: string[]
}

/** Describes the application's tables as PostgreSQL itself normalises them. */
export async function readCatalog({ client, name }: Pick<TestSchema, 'client' | 'name'>): Promise<Catalog> {
  const strip = (definition: string) => definition.replaceAll(`${name}.`, '')
  const { rows: columns } = await client.query<{ key: string; definition: string }>(`
    SELECT c.relname || '.' || a.attname AS key,
      format_type(a.atttypid, a.atttypmod)
        || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END
        || COALESCE(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '') AS definition
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid AND c.relkind IN ('r', 'p')
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE c.relnamespace = $1::regnamespace AND c.relname <> 'schema_migrations' AND a.attnum > 0 AND NOT a.attisdropped`, [name])
  const { rows: indexes } = await client.query<{ key: string; definition: string }>(`
    SELECT c.relname AS key, pg_get_indexdef(i.indexrelid) AS definition
    FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    WHERE c.relnamespace = $1::regnamespace AND i.indrelid <> COALESCE(to_regclass('schema_migrations'), 0)`, [name])
  const { rows: constraints } = await client.query<{ key: string; definition: string; convalidated: boolean }>(`
    SELECT conrelid::regclass || '.' || conname AS key, pg_get_constraintdef(oid) AS definition, convalidated
    FROM pg_constraint WHERE connamespace = $1::regnamespace AND conrelid NOT IN (0, COALESCE(to_regclass('schema_migrations'), 0))`, [name])
  const collect = (rows: Array<{ key: string; definition: string }>) => Object.fromEntries(
    rows.map((row) => [row.key, strip(row.definition)] as const).sort(([a], [b]) => a.localeCompare(b)),
  )
  return {
    columns: collect(columns),
    indexes: collect(indexes),
    constraints: collect(constraints.map((row) => ({ ...row, definition: row.definition.replace(/ NOT VALID$/, '') }))),
    unvalidated: constraints.filter((row) => !row.convalidated).map((row) => row.key),
  }
}
