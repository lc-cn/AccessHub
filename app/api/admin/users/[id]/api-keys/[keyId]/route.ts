import { NextResponse } from 'next/server'
import { requireAdminActor } from '@/lib/admin-auth'
import { AccountError } from '@/lib/account/errors'
import { getSession } from '@/lib/account/session'
import { requireStrongSession } from '@/lib/account/strong-session'
import { revokeApiKeyAsAdmin } from '@/lib/api-keys'

type Context = { params: Promise<{ id: string; keyId: string }> }

export async function DELETE(_request: Request, context: Context) {
  const actorId = await requireAdminActor()
  if (!actorId) return NextResponse.json({ error: '无权操作' }, { status: 403 })
  try {
    const current = await getSession()
    if (!current?.session) return NextResponse.json({ error: '请重新登录' }, { status: 401 })
    await requireStrongSession(current.session)
    const { id: userId, keyId } = await context.params
    const revoked = await revokeApiKeyAsAdmin({ actorId, userId, keyId })
    if (!revoked) throw new AccountError('api_key_not_found', 'API Key 不存在或已经撤销。', 404)
    return NextResponse.json({ ok: true, revokedAt: revoked.revokedAt })
  } catch (error) {
    if (error instanceof AccountError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    console.error('[admin-user] failed to revoke API key', error)
    return NextResponse.json({ error: '撤销 API Key 失败，请稍后重试' }, { status: 500 })
  }
}
