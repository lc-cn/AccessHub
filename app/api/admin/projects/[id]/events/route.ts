import { NextResponse } from 'next/server'
import { requireAdminActor } from '@/lib/admin-auth'
import { listRecentProjectEvents } from '@/lib/project-events'

type Context = { params: Promise<{ id: string }> }

export async function GET(_request: Request, context: Context) {
  if (!(await requireAdminActor())) return NextResponse.json({ error: '无权访问' }, { status: 403 })
  const { id } = await context.params
  return NextResponse.json({ events: await listRecentProjectEvents(id) })
}
