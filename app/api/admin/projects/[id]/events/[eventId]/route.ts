import { NextResponse } from 'next/server'
import { AccountError } from '@/lib/account/errors'
import { getSession } from '@/lib/account/session'
import { requireStrongSession } from '@/lib/account/strong-session'
import { requireAdminActor } from '@/lib/admin-auth'
import { dispatchProjectEvents, ProjectEventError, retryProjectEvent, revokePurchase } from '@/lib/project-events'

type Context = { params: Promise<{ id: string; eventId: string }> }

/** `retry` delivers an event again; `revoke` withdraws the purchase it announced, for good. */
export async function POST(request: Request, context: Context) {
  const actorId = await requireAdminActor()
  if (!actorId) return NextResponse.json({ error: '无权操作' }, { status: 403 })
  const { id: projectId, eventId } = await context.params
  const body = await request.json().catch(() => null) as { action?: unknown } | null
  if (body?.action !== 'retry' && body?.action !== 'revoke') return NextResponse.json({ error: '未知操作' }, { status: 400 })
  try {
    if (body.action === 'revoke') {
      const current = await getSession()
      if (!current?.session) return NextResponse.json({ error: '请重新登录' }, { status: 401 })
      await requireStrongSession(current.session)
    }
    const event = body.action === 'retry' ? await retryProjectEvent({ projectId, eventId }) : await revokePurchase({ projectId, eventId, actorId })
    const delivery = await dispatchProjectEvents({ ids: [event.id] })
    return NextResponse.json({ ok: true, eventId: event.id, delivered: delivery.delivered === 1 })
  } catch (error) {
    if (error instanceof AccountError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    if (error instanceof ProjectEventError) return NextResponse.json({ error: error.message }, { status: 409 })
    throw error
  }
}
