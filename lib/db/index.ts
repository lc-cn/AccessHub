import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Client, Pool, type PoolClient, type QueryResult } from 'pg'
import { normalizeDatabaseUrl } from '@/lib/database-url'
import { getHyperdriveConnectionString } from '#accesshub-platform-bindings'
import { createRequestDatabaseRunner } from './request-database'
import * as schema from './schema'

let nodePool: Pool | null = null

function getNodePool() {
  if (!nodePool) {
    nodePool = new Pool({
      connectionString: normalizeDatabaseUrl(process.env.DATABASE_URL),
      max: 5,
      connectionTimeoutMillis: 10_000,
      keepAlive: true,
    })
    // Without a listener, losing an idle connection (a database restart, for
    // example) is an unhandled 'error' event that ends the Node process.
    nodePool.on('error', (error) => console.error('[database] idle connection lost', error.message))
  }
  return nodePool
}

async function connectHyperdrive(connectionString: string) {
  const client = new Client({ connectionString: normalizeDatabaseUrl(connectionString) })
  await client.connect()
  return client
}

/**
 * Drizzle expects a Pool-like client at module initialization time, while
 * Workers only permits database connections inside a request. Hyperdrive
 * already owns the durable connection pool, so create a lightweight pg Client
 * for each operation instead of opening pool connections in module scope.
 *
 * It must extend Pool. Drizzle only takes one connection for a transaction from
 * a Pool, which it recognises by `instanceof` or by class name, and the Worker
 * build removes class names. Otherwise each statement of a transaction runs on
 * its own connection, so nothing is atomic or rolled back.
 */
class RequestScopedPool extends Pool {
  override async query(query: unknown, values?: unknown): Promise<QueryResult> {
    const connectionString = getHyperdriveConnectionString()
    if (!connectionString) return getNodePool().query(query as never, values as never)

    const client = await connectHyperdrive(connectionString)
    try {
      return await client.query(query as never, values as never)
    } finally {
      await client.end()
    }
  }

  override async connect(): Promise<PoolClient> {
    const connectionString = getHyperdriveConnectionString()
    if (!connectionString) return getNodePool().connect()

    const client = await connectHyperdrive(connectionString) as Client & { release: () => void }
    client.release = () => { void client.end() }
    return client as unknown as PoolClient
  }
}

export const pool: Pool = new RequestScopedPool()
export const db = drizzle(pool, { schema })

type AccessHubDatabase = NodePgDatabase<typeof schema>

export const withRequestDatabase = createRequestDatabaseRunner<AccessHubDatabase, Client>({
  resolveConnectionString: getHyperdriveConnectionString,
  connect: connectHyperdrive,
  createDatabase: (client) => drizzle(client, { schema }),
  fallback: db,
})
