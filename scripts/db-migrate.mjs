// 按编号执行 drizzle/ 下尚未应用的增量 SQL：pnpm db:migrate
//   --status                     只列出待执行的迁移，不做修改
//   --applied-through=<文件名>    数据库没有迁移记录时，声明已经执行到哪个文件
// 每个迁移在单独的事务中执行；失败时回滚该迁移并停止，之前成功的保留。
import { readdirSync, readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { connect, CREATE_HISTORY, DatabaseScriptError, LOCK_DATABASE_SETUP } from './database.mjs'

const MIGRATIONS = new URL('../drizzle/', import.meta.url)
// 迁移记录出现之前的最后一个迁移，以及只有它执行后才存在的列。
const LAST_UNRECORDED = { name: '0023_service_api_contract.sql', table: 'service_apis', column: 'requestBodyExample' }

const files = readdirSync(MIGRATIONS).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()

async function readAppliedThrough(client, declared) {
  const { rows: [{ recorded, initialised }] } = await client.query(`SELECT to_regclass('schema_migrations') IS NOT NULL AS recorded, to_regclass('service_apis') IS NOT NULL AS initialised`)
  const last = recorded ? (await client.query('SELECT max("name" COLLATE "C") AS name FROM "schema_migrations"')).rows[0].name : null
  if (last) {
    if (declared) throw new DatabaseScriptError(`数据库已有迁移记录（执行到 ${last}），不能再使用 --applied-through`)
    if (!files.includes(last)) throw new DatabaseScriptError(`数据库已执行到 ${last}，但当前代码中没有这个文件，请使用更新的代码`)
    return last
  }
  if (declared) {
    if (!files.includes(declared)) throw new DatabaseScriptError(`drizzle/ 中没有 ${declared}`)
    // 更早的文件不是为本脚本编写的，例如 0020 自带事务。
    if (declared < LAST_UNRECORDED.name) throw new DatabaseScriptError(`请先手动执行到 ${LAST_UNRECORDED.name}`)
    return declared
  }
  if (!initialised) throw new DatabaseScriptError('没有找到 AccessHub 的表。空数据库请使用 pnpm db:init')
  const { rowCount } = await client.query('SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass($1) AND attname = $2 AND NOT attisdropped', [LAST_UNRECORDED.table, LAST_UNRECORDED.column])
  if (!rowCount) throw new DatabaseScriptError(`数据库没有迁移记录，结构也早于 ${LAST_UNRECORDED.name}。请先按编号手动执行到该文件`)
  return LAST_UNRECORDED.name
}

/** 执行下一个迁移，返回文件名；没有待执行的迁移时返回 null。 */
async function applyNext(client, declared) {
  let name = null
  await client.query('BEGIN')
  try {
    // 并发执行时逐个进行，后来者会看到前者写入的记录。
    await client.query(LOCK_DATABASE_SETUP)
    const through = await readAppliedThrough(client, declared)
    name = files.find((file) => file > through) ?? null
    await client.query(CREATE_HISTORY)
    await client.query('INSERT INTO "schema_migrations" ("name") VALUES ($1) ON CONFLICT DO NOTHING', [through])
    if (name) {
      // 等不到表锁时尽快放弃，不长时间阻塞线上请求。
      await client.query("SET LOCAL lock_timeout = '10s'")
      await client.query(readFileSync(new URL(name, MIGRATIONS), 'utf8'))
      await client.query('INSERT INTO "schema_migrations" ("name") VALUES ($1)', [name])
    }
    await client.query('COMMIT')
    return name
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    if (error instanceof DatabaseScriptError) throw error
    throw new DatabaseScriptError(`${name ?? '读取迁移记录'} 执行失败，已回滚（${error?.code ?? '未知错误'}）：${error?.message}`)
  }
}

let client
try {
  const { values } = parseArgs({ options: { status: { type: 'boolean' }, 'applied-through': { type: 'string' } } })
  client = await connect()
  const { rows: [target] } = await client.query('SELECT current_database() AS database, current_schema() AS schema')
  console.log(`数据库 ${target.database}（schema ${target.schema}）`)
  if (values.status) {
    const through = await readAppliedThrough(client, values['applied-through'])
    const pending = files.filter((file) => file > through)
    console.log(`已执行到 ${through}。${pending.length ? `待执行：${pending.join('、')}` : '没有待执行的迁移。'}`)
  } else {
    let declared = values['applied-through']
    let count = 0
    for (;;) {
      const name = await applyNext(client, declared)
      if (!name) break
      declared = undefined
      count += 1
      console.log(`已执行 ${name}`)
    }
    console.log(count ? `完成，共执行 ${count} 个迁移。` : '没有待执行的迁移。')
  }
} catch (error) {
  console.error(error instanceof DatabaseScriptError || error?.code?.startsWith('ERR_PARSE_ARGS') ? error.message : `迁移失败（${error?.code ?? error?.name ?? '未知错误'}）`)
  process.exitCode = 1
} finally {
  await client?.end().catch(() => {})
}
