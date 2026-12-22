import { NextResponse } from 'next/server'
import { requireAdminActor } from '@/lib/admin-auth'
import { retryAfdianOrder } from '@/lib/afdian-order-retry'
import { CommerceCommandError } from '@/lib/commerce-orchestration'

type Context = { params: Promise<{ id: string }> }

export async function POST(_request: Request, context: Context) {
  const actorId = await requireAdminActor()
  if (!actorId) return NextResponse.json({ error: '无权操作' }, { status: 403 })
  const { id } = await context.params
  try {
    return NextResponse.json({ result: await retryAfdianOrder({ providerEventId: id, actorId }) })
  } catch (error) {
    if (error instanceof CommerceCommandError) return NextResponse.json({ error: error.message }, { status: error.retryable ? 503 : 409 })
    console.error('[commerce] failed to retry an Afdian order', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: '重试失败，请稍后再试' }, { status: 500 })
  }
}
