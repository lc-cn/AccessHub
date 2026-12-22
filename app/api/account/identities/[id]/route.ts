import { NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { account } from '@/lib/db/schema'
import { requireSession } from '@/lib/account'
import { AccountError } from '@/lib/account/errors'
import { requireStrongSession } from '@/lib/account/strong-session'
import { recordSecurityEventBestEffort } from '@/lib/account/security-events'
import { AFDIAN_PROVIDER_ID } from '@/lib/afdian-oauth'

/** Only the Afdian link can be removed. Notices about a disabled account need the ProfileHub identity. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const current = await requireSession()
    await requireStrongSession(current.session)
    const { id } = await params
    const [removed] = await db.delete(account).where(and(eq(account.id, id), eq(account.userId, current.user.id), eq(account.providerId, AFDIAN_PROVIDER_ID))).returning({ id: account.id })
    if (!removed) return NextResponse.json({ error: '没有找到可以解除的绑定。' }, { status: 404 })
    await recordSecurityEventBestEffort({ actorId: current.user.id, action: 'account.identity.unlinked', resourceId: id })
    return NextResponse.json({ ok: true })
  } catch (error) {
    if (error instanceof AccountError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    return NextResponse.json({ error: '解除绑定失败，请稍后重试。' }, { status: 500 })
  }
}
