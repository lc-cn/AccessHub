import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { withRequestDatabase } from '@/lib/db'

export const dynamic = 'force-dynamic'

/** Public readiness probe. It reports only whether the database answers. */
export async function GET() {
  const headers = { 'cache-control': 'no-store' }
  try {
    await withRequestDatabase((database) => database.execute(sql`select 1`))
    return NextResponse.json({ status: 'ok' }, { headers })
  } catch (error) {
    console.error('[health] database check failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ status: 'unavailable' }, { status: 503, headers })
  }
}
