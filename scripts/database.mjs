// db:init 与 db:migrate 共用的数据库连接和迁移记录。
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const ENV_FILE = new URL('../.env.local', import.meta.url)

export const LOCK_DATABASE_SETUP = "SELECT pg_advisory_xact_lock(hashtext('accesshub.db-init'))"

/** 每个已执行的迁移一行。只由脚本读写，应用不使用。 */
export const CREATE_HISTORY = 'CREATE TABLE IF NOT EXISTS "schema_migrations" ("name" text PRIMARY KEY, "appliedAt" timestamp NOT NULL DEFAULT now())'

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
export class DatabaseScriptError extends Error {}

function loadConnectionString() {
  if (!process.env.DATABASE_URL && existsSync(ENV_FILE)) {
    delete process.env.DATABASE_URL
    process.loadEnvFile(fileURLToPath(ENV_FILE))
  }
  const value = process.env.DATABASE_URL
  if (!value) throw new DatabaseScriptError('未配置 DATABASE_URL：请设置环境变量，或写入项目根目录的 .env.local')
  // 与 lib/database-url.ts 的 normalizeDatabaseUrl 保持一致。
  return value.replace(/([?&]sslmode=)(prefer|require|verify-ca)(?=&|$)/i, '$1verify-full')
}

export async function connect() {
  const connectionString = loadConnectionString()
  try {
    const client = new pg.Client({ connectionString, connectionTimeoutMillis: 15_000 })
    // 连接中途断开时，失败会体现在正在执行的查询上；这里避免未处理的 error 事件打印细节。
    client.on('error', () => {})
    await client.connect()
    return client
  } catch (error) {
    const hint = CONNECTION_HINTS[error?.code] ?? '请检查 DATABASE_URL、网络与 TLS 设置'
    throw new DatabaseScriptError(`无法连接数据库（${error?.code ?? '未知错误'}）：${hint}`)
  }
}
