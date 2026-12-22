import { NextResponse } from 'next/server'
import { requireAdminActor } from '@/lib/admin-auth'
import { isUniqueViolation, parseProjectInput, saveProject } from '@/lib/projects'

type Context = { params: Promise<{ id: string }> }

export async function PATCH(request: Request, context: Context) {
  const actorId = await requireAdminActor()
  if (!actorId) return NextResponse.json({ error: '无权操作' }, { status: 403 })
  const { id } = await context.params
  const parsed = parseProjectInput(await request.json().catch(() => null) ?? {})
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  try {
    const project = await saveProject({ id, actorId, value: parsed.value })
    return project ? NextResponse.json({ project }) : NextResponse.json({ error: '项目不存在' }, { status: 404 })
  } catch (error) {
    if (isUniqueViolation(error)) return NextResponse.json({ error: '项目编码已存在' }, { status: 409 })
    throw error
  }
}
