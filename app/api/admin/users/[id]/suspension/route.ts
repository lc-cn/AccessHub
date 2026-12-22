import { NextResponse } from 'next/server'
import { AccountError } from '@/lib/account/errors'
import { getSession } from '@/lib/account/session'
import { requireStrongSession } from '@/lib/account/strong-session'
import { requireAdminActor } from '@/lib/admin-auth'
import { parseSuspensionInput, setUserSuspended } from '@/lib/user-suspension'

type Context = { params: Promise<{ id: string }> }

export async function PUT(request: Request, context: Context) {
  const actorId = await requireAdminActor()
  if (!actorId) return NextResponse.json({ error: '无权操作' }, { status: 403 })
  try {
    const current = await getSession()
    if (!current?.session) return NextResponse.json({ error: '请重新登录' }, { status: 401 })
    await requireStrongSession(current.session)
    const { id: userId } = await context.params
    const parsed = parseSuspensionInput(await request.json().catch(() => null) ?? {})
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const result = await setUserSuspended({ actorId, userId, ...parsed.value })
    if (!result) return NextResponse.json({ error: '用户不存在' }, { status: 404 })
    return NextResponse.json({ ok: true, suspendedAt: result.suspendedAt })
  } catch (error) {
    if (error instanceof AccountError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    console.error('[admin-user] failed to change user suspension', error)
    return NextResponse.json({ error: '状态没有更改，请稍后重试' }, { status: 500 })
  }
}
