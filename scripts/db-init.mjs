// 在空数据库中一次建出 AccessHub 的完整结构：pnpm db:init
// 只用于全新的库。目标 schema 已有任何表时拒绝执行，不删除也不修改已有数据。
import { readFileSync } from 'node:fs'
import { connect, CREATE_HISTORY, DatabaseScriptError, LOCK_DATABASE_SETUP } from './database.mjs'

const BASELINE = new URL('../drizzle/baseline/schema.sql', import.meta.url)

async function initialise(client) {
  const baseline = readFileSync(BASELINE, 'utf8')
  const through = /^-- baseline-through: (\S+)$/m.exec(baseline)?.[1]
  if (!through) throw new DatabaseScriptError('基线文件缺少 baseline-through 标记')

  await client.query('BEGIN')
  try {
    // 同一数据库上并发执行时逐个进行，后来者会看到已建好的表并拒绝。
    await client.query(LOCK_DATABASE_SETUP)
    const { rows: [target] } = await client.query('SELECT current_database() AS database, current_schema() AS schema, extract(timezone FROM now())::int AS offset')
    if (!target.schema) throw new DatabaseScriptError('当前 search_path 中没有可用的 schema')

    const { rows: tables } = await client.query(
      `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'f') ORDER BY c.relname`,
      [target.schema],
    )
    if (tables.length) {
      const names = tables.slice(0, 5).map((table) => table.name).join('、')
      throw new DatabaseScriptError(
        `拒绝执行：数据库 ${target.database} 的 schema ${target.schema} 已有 ${tables.length} 张表（${names}${tables.length > 5 ? ' 等' : ''}）。`
        + '\ndb:init 只能用于空数据库，未做任何修改。已有数据库请使用 pnpm db:migrate 升级。',
      )
    }

    // 只在目标 schema 内解析名称，避免外键指向 search_path 中其他 schema 的同名表。
    await client.query("SELECT set_config('search_path', quote_ident($1), true)", [target.schema])
    await client.query(baseline)
    await client.query(CREATE_HISTORY)
    await client.query('INSERT INTO "schema_migrations" ("name") VALUES ($1)', [through])
    await client.query('COMMIT')
    return { ...target, through }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    if (error instanceof DatabaseScriptError) throw error
    throw new DatabaseScriptError(`初始化失败，已回滚（${error?.code ?? '未知错误'}）：${error?.message}`)
  }
}

let client
try {
  client = await connect()
  const result = await initialise(client)
  console.log(`已初始化数据库 ${result.database}（schema ${result.schema}），结构等同于迁移至 ${result.through}。`)
  if (result.offset !== 0) {
    console.warn(`注意：数据库会话时区不是 UTC。应用按 UTC 读写 timestamp，请在启动前执行：ALTER DATABASE "${result.database}" SET timezone TO 'UTC';`)
  }
  console.log('以后升级时执行 pnpm db:migrate。')
  console.log('下一步：登录后台创建第一个订阅计划，它会自动成为默认计划；没有默认计划时网关会返回 403。')
} catch (error) {
  console.error(error instanceof DatabaseScriptError ? error.message : `初始化失败（${error?.code ?? error?.name ?? '未知错误'}）`)
  process.exitCode = 1
} finally {
  await client?.end().catch(() => {})
}
