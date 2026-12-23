import { NextResponse } from 'next/server'
import { AccountError } from '@/lib/account/errors'
import { getSession } from '@/lib/account/session'
import { requireStrongSession } from '@/lib/account/strong-session'
import { requireAdminActor } from '@/lib/admin-auth'
import { issueProjectCredentials, revokeReplacedCredentials } from '@/lib/projects'

type Context = { params: Promise<{ id: string }> }

async function handle(context: Context, failure: string, run: (id: string, actorId: string) => Promise<Response | null>) {
  const actorId = await requireAdminActor()
  if (!actorId) return NextResponse.json({ error: '无权操作' }, { status: 403 })
  try {
    const current = await getSession()
    if (!current?.session) return NextResponse.json({ error: '请重新登录' }, { status: 401 })
    await requireStrongSession(current.session)
    const { id } = await context.params
    return await run(id, actorId) ?? NextResponse.json({ error: '项目不存在' }, { status: 404 })
  } catch (error) {
    if (error instanceof AccountError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    console.error('[projects] failed to change credentials', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: failure }, { status: 500 })
  }
}

/** `{ "leaked": true }` also stops every earlier pair instead of letting it overlap. */
export const POST = (request: Request, context: Context) => handle(context, '生成项目凭据失败，请稍后重试', async (id, actorId) => {
  const body = await request.json().catch(() => null)
  const issued = await issueProjectCredentials(id, actorId, { leaked: body?.leaked === true })
  return issued && NextResponse.json(issued, { status: 201, headers: { 'cache-control': 'no-store, private' } })
})

/** Stops the replaced credentials before their overlap ends. The current ones are not affected. */
export const DELETE = (_request: Request, context: Context) => handle(context, '停用旧凭据失败，请稍后重试', async (id, actorId) => {
  const result = await revokeReplacedCredentials(id, actorId)
  return result && NextResponse.json(result)
})
