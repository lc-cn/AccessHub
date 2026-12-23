import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { requireAdminActor } from '@/lib/admin-auth'
import { presentServiceAuth, type ServiceAuthType } from '@/lib/api-services'
import { db } from '@/lib/db'
import { activityLogs, apiServices, serviceApis } from '@/lib/db/schema'
import { convertOpenApiDocument, MAX_OPENAPI_DOCUMENT_BYTES, parseOpenApiImportRequest } from '@/lib/openapi-import'
import { invalidateServiceCatalog } from '@/lib/read-model-cache'

type Context = { params: Promise<{ serviceId: string }> }

// The document travels as a JSON string, where escaping quotes and newlines can double its size.
const MAX_REQUEST_BYTES = MAX_OPENAPI_DOCUMENT_BYTES * 2 + 64 * 1024

export async function POST(request: Request, context: Context) {
  const actorId = await requireAdminActor()
  if (!actorId) return NextResponse.json({ error: '无权操作' }, { status: 403 })
  const { serviceId } = await context.params
  const text = await readLimitedText(request, MAX_REQUEST_BYTES)
  if (text === null) return NextResponse.json({ error: 'OpenAPI 文档不能超过 2 MB，请拆分后再导入' }, { status: 413 })
  let body: unknown = null
  try { body = JSON.parse(text) } catch { /* rejected by the parser below */ }
  const input = parseOpenApiImportRequest(body)
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 })

  const [service] = await db.select({ id: apiServices.id, code: apiServices.code, authType: apiServices.authType, authConfigEncrypted: apiServices.authConfigEncrypted }).from(apiServices).where(eq(apiServices.id, serviceId)).limit(1)
  if (!service) return NextResponse.json({ error: '服务不存在' }, { status: 404 })
  let auth: { authHeader?: string; authQuery?: string }
  try { auth = presentServiceAuth(service.authType as ServiceAuthType, service.authConfigEncrypted) }
  catch (error) {
    console.error('[openapi-import] failed to read service auth', { serviceId, error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: '服务鉴权配置无法读取，请先检查上游鉴权设置' }, { status: 503 })
  }

  const { mode, document, codes, usageUnits, chargeOn, timeoutMs, enabled } = input.value
  const converted = convertOpenApiDocument(document, { usageUnits, chargeOn, timeoutMs, enabled, authHeader: auth.authHeader, authQuery: auth.authQuery })
  if (!converted.ok) return NextResponse.json({ error: converted.error }, { status: 400 })
  const existing = await db.select({ code: serviceApis.code }).from(serviceApis).where(eq(serviceApis.serviceId, serviceId))
  const existingCodes = new Set(existing.map((item) => item.code))

  if (mode === 'preview') {
    const { entries, ...rest } = converted.value
    return NextResponse.json({ ...rest, operations: entries.map(({ api, warnings }) => ({ code: api.code, name: api.name, description: api.description, method: api.method, path: api.path, parameters: api.parameters, warnings, conflict: existingCodes.has(api.code) })) })
  }

  const available = new Map(converted.value.entries.map(({ api }) => [api.code, api]))
  if (codes.some((code) => !available.has(code))) return NextResponse.json({ error: '所选 API 与文档内容不一致，请重新预览' }, { status: 400 })
  const rows = codes.filter((code) => !existingCodes.has(code)).map((code) => ({ id: randomUUID(), serviceId, ...available.get(code)! }))
  try {
    const created = rows.length === 0 ? [] : await db.transaction(async (tx) => {
      // A code created since the check above is left untouched and reported as a conflict.
      const inserted = await tx.insert(serviceApis).values(rows).onConflictDoNothing({ target: [serviceApis.serviceId, serviceApis.code] }).returning()
      if (inserted.length) await tx.insert(activityLogs).values({ id: randomUUID(), actorId, action: 'service_api.imported', resourceType: 'api_service', resourceId: serviceId, detail: `${service.code} 导入 ${inserted.length} 个 API（${enabled ? '启用' : '停用'}）：${inserted.map((api) => api.code).join('、')}`.slice(0, 2000) })
      return inserted
    })
    if (created.length) await invalidateServiceCatalog()
    const createdCodes = new Set(created.map((api) => api.code))
    return NextResponse.json({ apis: created, conflicts: codes.filter((code) => !createdCodes.has(code)) }, { status: created.length ? 201 : 200 })
  } catch (error) {
    console.error('[openapi-import] import failed', { serviceId, error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: '导入失败，没有写入任何 API，请稍后重试' }, { status: 500 })
  }
}

async function readLimitedText(request: Request, limit: number) {
  if (Number(request.headers.get('content-length')) > limit) return null
  if (!request.body) return ''
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    if (size > limit) { await reader.cancel(); return null }
    text += decoder.decode(value, { stream: true })
  }
}
