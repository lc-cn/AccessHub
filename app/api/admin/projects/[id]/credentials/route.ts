import { NextResponse } from 'next/server'
import { AccountError } from '@/lib/account/errors'
import { getSession } from '@/lib/account/session'
import { requireStrongSession } from '@/lib/account/strong-session'
import { requireAdminActor } from '@/lib/admin-auth'
import { issueProjectCredentials } from '@/lib/projects'

type Context = { params: Promise<{ id: string }> }

export async function POST(_request: Request, context: Context) {
  const actorId = await requireAdminActor()
  if (!actorId) return NextResponse.json({ error: '无权操作' }, { status: 403 })
  try {
    const current = await getSession()
    if (!current?.session) return NextResponse.json({ error: '请重新登录' }, { status: 401 })
    await requireStrongSession(current.session)
    const { id } = await context.params
    const issued = await issueProjectCredentials(id, actorId)
    if (!issued) return NextResponse.json({ error: '项目不存在' }, { status: 404 })
    return NextResponse.json(issued, { status: 201, headers: { 'cache-control': 'no-store, private' } })
  } catch (error) {
    if (error instanceof AccountError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    console.error('[projects] failed to issue credentials', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: '生成项目凭据失败，请稍后重试' }, { status: 500 })
  }
}
