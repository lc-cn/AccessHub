import { NextResponse } from 'next/server'
import { requireAdminActor } from '@/lib/admin-auth'
import { setPlanBenefits } from '@/lib/plan-benefits'

type Context = { params: Promise<{ id: string }> }

export async function PUT(request: Request, context: Context) {
  const actorId = await requireAdminActor()
  if (!actorId) return NextResponse.json({ error: '无权操作' }, { status: 403 })
  const { id } = await context.params
  const body = (await request.json().catch(() => null) ?? {}) as { permissionIds?: unknown }
  if (!Array.isArray(body.permissionIds) || body.permissionIds.some((item) => typeof item !== 'string' || !item)) return NextResponse.json({ error: '请选择有效的 API 权益' }, { status: 400 })
  const result = await setPlanBenefits(id, [...new Set(body.permissionIds as string[])], actorId)
  return result.ok ? NextResponse.json({ permissionIds: result.permissionIds }) : NextResponse.json({ error: result.error }, { status: result.status })
}
