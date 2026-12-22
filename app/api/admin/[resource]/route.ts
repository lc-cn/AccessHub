import { NextResponse } from 'next/server'
import { GET as readAdmin, POST as createAdmin } from '@/lib/admin-api'
import { requireAdminActor } from '@/lib/admin-auth'
import { isAdminListResource, parseAdminListQuery, readAdminList } from '@/lib/admin-lists'
import { withRequestDatabase } from '@/lib/db'

const readableSections: Record<string, string> = {
  plans: 'plans',
  skus: 'skus',
  permissions: 'permissions',
  services: 'services',
  'afdian-mappings': 'afdian',
}

const creatableTypes: Record<string, string> = {
  plans: 'plan',
  skus: 'sku',
  'redeem-codes': 'codes',
  permissions: 'permission',
  services: 'service',
  'afdian-mappings': 'afadian-mapping',
}

type Context = { params: Promise<{ resource: string }> }

export async function GET(request: Request, context: Context) {
  const { resource } = await context.params
  if (isAdminListResource(resource)) {
    if (!(await requireAdminActor())) return NextResponse.json({ error: '无权访问' }, { status: 403 })
    const query = parseAdminListQuery(new URL(request.url).searchParams)
    return withRequestDatabase(async (db) => NextResponse.json(await readAdminList(db, resource, query)))
  }
  const section = readableSections[resource]
  if (!section) return NextResponse.json({ error: '管理资源不存在' }, { status: 404 })
  const url = new URL(request.url)
  url.searchParams.set('section', section)
  return readAdmin(new Request(url, { headers: request.headers }))
}

export async function POST(request: Request, context: Context) {
  const { resource } = await context.params
  const type = creatableTypes[resource]
  if (!type) return NextResponse.json({ error: '该管理资源不支持新增' }, { status: 405 })
  const body = await request.json().catch(() => ({}))
  return createAdmin(new Request(request.url, {
    method: 'POST',
    headers: request.headers,
    body: JSON.stringify({ ...body, type }),
  }))
}
