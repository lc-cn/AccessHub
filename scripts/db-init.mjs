// 在空数据库中一次建出 AccessHub 的完整结构：pnpm db:init
// 只用于全新的库。目标 schema 已有任何表时拒绝执行，不删除也不修改已有数据。
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const BASELINE = new URL('../drizzle/baseline/schema.sql', import.meta.url)
const ENV_FILE = new URL('../.env.local', import.meta.url)

const CONNECTION_HINTS = {
  ECONNREFUSED: '目标主机拒绝连接，请确认 PostgreSQL 已启动、端口正确',
  ENOTFOUND: '无法解析数据库主机名',
  ETIMEDOUT: '连接超时',
  ERR_INVALID_URL: 'DATABASE_URL 格式无效；密码中的特殊字符需要 URL 编码',
  '28P01': '用户名或密码错误',
  '28000': '服务器拒绝了该用户的访问',
  '3D000': '数据库不存在，请先执行 createdb 创建空数据库',
}

/** 只包含可安全输出的文字；其余异常不直接打印，以免带出连接串。 */
class InitError extends Error {}

function loadConnectionString() {
  if (!process.env.DATABASE_URL && existsSync(ENV_FILE)) {
    delete process.env.DATABASE_URL
    process.loadEnvFile(fileURLToPath(ENV_FILE))
  }
  const value = process.env.DATABASE_URL
  if (!value) throw new InitError('未配置 DATABASE_URL：请设置环境变量，或写入项目根目录的 .env.local')
  // 与 lib/database-url.ts 的 normalizeDatabaseUrl 保持一致。
  return value.replace(/([?&]sslmode=)(prefer|require|verify-ca)(?=&|$)/i, '$1verify-full')
}

async function connect() {
  const connectionString = loadConnectionString()
  try {
    const client = new pg.Client({ connectionString, connectionTimeoutMillis: 15_000 })
    // 连接中途断开时，失败会体现在正在执行的查询上；这里避免未处理的 error 事件打印细节。
    client.on('error', () => {})
    await client.connect()
    return client
  } catch (error) {
    const hint = CONNECTION_HINTS[error?.code] ?? '请检查 DATABASE_URL、网络与 TLS 设置'
    throw new InitError(`无法连接数据库（${error?.code ?? '未知错误'}）：${hint}`)
  }
}

async function initialise(client) {
  const baseline = readFileSync(BASELINE, 'utf8')
  const through = /^-- baseline-through: (\S+)$/m.exec(baseline)?.[1]
  if (!through) throw new InitError('基线文件缺少 baseline-through 标记')

  await client.query('BEGIN')
  try {
    // 同一数据库上并发执行时逐个进行，后来者会看到已建好的表并拒绝。
    await client.query("SELECT pg_advisory_xact_lock(hashtext('accesshub.db-init'))")
    const { rows: [target] } = await client.query('SELECT current_database() AS database, current_schema() AS schema, extract(timezone FROM now())::int AS offset')
    if (!target.schema) throw new InitError('当前 search_path 中没有可用的 schema')

    const { rows: tables } = await client.query(
      `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'f') ORDER BY c.relname`,
      [target.schema],
    )
    if (tables.length) {
      const names = tables.slice(0, 5).map((table) => table.name).join('、')
      throw new InitError(
        `拒绝执行：数据库 ${target.database} 的 schema ${target.schema} 已有 ${tables.length} 张表（${names}${tables.length > 5 ? ' 等' : ''}）。`
        + '\ndb:init 只能用于空数据库，未做任何修改。已有数据库请按编号手动执行 drizzle/ 下尚未应用的增量 SQL。',
      )
    }

    // 只在目标 schema 内解析名称，避免外键指向 search_path 中其他 schema 的同名表。
    await client.query("SELECT set_config('search_path', quote_ident($1), true)", [target.schema])
    await client.query(baseline)
    await client.query('COMMIT')
    return { ...target, through }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    if (error instanceof InitError) throw error
    throw new InitError(`初始化失败，已回滚（${error?.code ?? '未知错误'}）：${error?.message}`)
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
  console.log('以后升级时，只需手动执行编号更大的增量 SQL。')
  console.log('下一步：登录后台创建第一个订阅计划，它会自动成为默认计划；没有默认计划时网关会返回 403。')
} catch (error) {
  console.error(error instanceof InitError ? error.message : `初始化失败（${error?.code ?? error?.name ?? '未知错误'}）`)
  process.exitCode = 1
} finally {
  await client?.end().catch(() => {})
}
