import { NextResponse } from 'next/server'
import { requireAdminActor } from '@/lib/admin-auth'
import { readAdminOrder } from '@/lib/admin-lists'
import { withRequestDatabase } from '@/lib/db'

type Context = { params: Promise<{ id: string }> }

export async function GET(_request: Request, context: Context) {
  if (!(await requireAdminActor())) return NextResponse.json({ error: '无权访问' }, { status: 403 })
  const { id } = await context.params
  return withRequestDatabase(async (db) => {
    const order = await readAdminOrder(db, id)
    return order ? NextResponse.json({ order }) : NextResponse.json({ error: '订单不存在' }, { status: 404 })
  })
}
