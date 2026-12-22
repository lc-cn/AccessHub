import { NextResponse } from 'next/server'
import { requireAdminActor } from '@/lib/admin-auth'
import { isUniqueViolation, listProjects, parseProjectInput, saveProject } from '@/lib/projects'

export async function GET() {
  if (!(await requireAdminActor())) return NextResponse.json({ error: '无权访问' }, { status: 403 })
  return NextResponse.json({ projects: await listProjects() })
}

export async function POST(request: Request) {
  const actorId = await requireAdminActor()
  if (!actorId) return NextResponse.json({ error: '无权操作' }, { status: 403 })
  const parsed = parseProjectInput(await request.json().catch(() => null) ?? {})
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  try {
    return NextResponse.json({ project: await saveProject({ actorId, value: parsed.value }) }, { status: 201 })
  } catch (error) {
    if (isUniqueViolation(error)) return NextResponse.json({ error: '项目编码已存在' }, { status: 409 })
    throw error
  }
}
