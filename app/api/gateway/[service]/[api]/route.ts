import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { authenticateApiKey } from '@/lib/api-keys'
import { UserSuspendedError } from '@/lib/user-suspension'
import { getGatewayApiKey } from '@/lib/gateway-auth'
import type { ServiceAuthType, ServiceParameter, ServiceTransport } from '@/lib/api-services'
import { prepareUpstreamRequest } from '@/lib/api-gateway-request'
import { dispatchUpstreamRequest, UpstreamBindingUnavailableError } from '@/lib/upstream-transport'
import { db } from '@/lib/db'
import { apiServices, serviceApis } from '@/lib/db/schema'
import { refundApiUsage, reserveApiUsage } from '@/lib/gateway-allowance'
import { chargedUsageUnits } from '@/lib/gateway-billing'
import { applyIdentityHeaders, forwardsIdentity, REQUEST_ID_HEADER } from '@/lib/gateway-identity'
import { gatewayResponseHeaders } from '@/lib/gateway-response'
import { hasPermission, resolveUserPermissions } from '@/lib/permissions'
import { recordGatewayRequest, type GatewayOutcome } from '@/lib/gateway-observability'

type Context = { params: Promise<{ service: string; api: string }> }

async function gateway(request: Request, context: Context) {
  const startedAt = Date.now()
  const requestId = randomUUID()
  const { service: serviceCode, api: apiCode } = await context.params
  // Browser sessions are not accepted: upstream content shares this origin, and
  // a cookie would let any page trigger billable calls.
  const apiKey = getGatewayApiKey(request)
  let principal: Awaited<ReturnType<typeof authenticateApiKey>> = null
  try { if (apiKey) principal = await authenticateApiKey(apiKey) } catch (error) {
    if (!(error instanceof UserSuspendedError)) throw error
    return NextResponse.json({ error: error.code, detail: error.message }, { status: 403, headers: { [REQUEST_ID_HEADER]: requestId } })
  }
  if (!principal) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: { 'www-authenticate': 'Bearer', [REQUEST_ID_HEADER]: requestId } })
  const [target] = await db.select({
    serviceId: apiServices.id, projectId: apiServices.projectId,
    transport: apiServices.transport, bindingName: apiServices.bindingName,
    baseUrl: apiServices.baseUrl, authType: apiServices.authType, authConfigEncrypted: apiServices.authConfigEncrypted,
    requiredPermissionId: apiServices.requiredPermissionId,
    apiId: serviceApis.id, path: serviceApis.path, methods: serviceApis.methods, accept: serviceApis.accept, parameters: serviceApis.parameters,
    usageUnits: serviceApis.usageUnits, chargeOn: serviceApis.chargeOn, timeoutMs: serviceApis.timeoutMs,
  }).from(apiServices).innerJoin(serviceApis, eq(serviceApis.serviceId, apiServices.id)).where(and(eq(apiServices.code, serviceCode), eq(serviceApis.code, apiCode), eq(apiServices.enabled, true), eq(serviceApis.enabled, true))).limit(1)
  if (!target) return NextResponse.json({ error: 'api_not_found' }, { status: 404, headers: { [REQUEST_ID_HEADER]: requestId } })
  const respond = async (response: Response, detail: { upstreamStatus?: number | null; chargedUsageUnits?: number; allowanceSource?: string | null; errorCode?: string | null; outcome?: GatewayOutcome } = {}) => {
    response.headers.set(REQUEST_ID_HEADER, requestId)
    await recordGatewayRequest({
      requestId,
      userId: principal.userId,
      apiKeyId: principal.apiKeyId,
      serviceId: target.serviceId,
      apiId: target.apiId,
      requestMethod: request.method,
      responseStatus: response.status,
      upstreamStatus: detail.upstreamStatus,
      configuredUsageUnits: target.usageUnits,
      chargedUsageUnits: detail.chargedUsageUnits,
      allowanceSource: detail.allowanceSource,
      errorCode: detail.errorCode,
      outcome: detail.outcome,
      startedAt,
    })
    return response
  }
  const permissionSet = await resolveUserPermissions(db, principal.userId)
  if (!hasPermission(permissionSet, target.requiredPermissionId, target.projectId)) return respond(NextResponse.json({ error: 'permission_denied' }, { status: 403 }), { errorCode: 'permission_denied' })
  if (!target.methods.includes(request.method)) return respond(NextResponse.json({ error: 'method_not_allowed', expected: target.methods[0], allowed: target.methods }, { status: 405, headers: { allow: target.methods.join(', ') } }), { errorCode: 'method_not_allowed' })

  const prepared = await prepareUpstreamRequest(request, target.baseUrl, target.path, target.parameters as ServiceParameter[], target.authType as ServiceAuthType, target.authConfigEncrypted, target.accept)
  if (!prepared.ok) return respond(NextResponse.json({ error: prepared.code, detail: prepared.error }, { status: prepared.status }), { errorCode: prepared.code })
  const referenceId = `service_api:${target.apiId}`
  // Reserve before calling the upstream, so concurrent calls cannot pass one
  // remaining allowance, and refund when the call turns out not to be billable.
  const reservation = await reserveApiUsage(principal.userId, target.usageUnits, referenceId, { projectId: target.projectId })
  if (!reservation.ok) return respond(NextResponse.json(reservation.body, { status: reservation.status }), { errorCode: String(reservation.body.error || 'allowance_rejected') })
  const refund = async () => {
    if (!reservation.charge) return true
    try {
      await refundApiUsage(principal.userId, reservation.charge)
      return true
    } catch (error) {
      console.error('[gateway] allowance refund failed', { requestId, error: error instanceof Error ? error.message : String(error) })
      return false
    }
  }

  let upstream: Response
  try {
    prepared.headers.set(REQUEST_ID_HEADER, requestId)
    if (forwardsIdentity(serviceCode)) await applyIdentityHeaders(prepared.headers, principal.userId)
    upstream = await dispatchUpstreamRequest({
      transport: target.transport as ServiceTransport,
      bindingName: target.bindingName,
      url: prepared.url,
      method: request.method,
      headers: prepared.headers,
      body: prepared.body,
      timeoutMs: target.timeoutMs,
    })
  } catch (error) {
    const usageUnits = await refund() ? 0 : target.usageUnits
    if (error instanceof UpstreamBindingUnavailableError) return respond(NextResponse.json({ error: 'upstream_binding_unavailable', detail: error.message, usageUnits, configuredUsageUnits: target.usageUnits }, { status: 503 }), { errorCode: 'upstream_binding_unavailable', chargedUsageUnits: usageUnits, outcome: 'upstream_error' })
    const timeout = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    const errorCode = timeout ? 'upstream_timeout' : 'upstream_unavailable'
    return respond(NextResponse.json({ error: errorCode, usageUnits, configuredUsageUnits: target.usageUnits }, { status: timeout ? 504 : 502 }), { errorCode, chargedUsageUnits: usageUnits, outcome: 'upstream_error' })
  }

  const billable = chargedUsageUnits(upstream.status, target.usageUnits, target.chargeOn) > 0
  const unitsCharged = billable || !await refund() ? target.usageUnits : 0
  const responseHeaders = gatewayResponseHeaders(upstream.headers, requestId)
  responseHeaders.set('x-accesshub-usage-units', String(unitsCharged))
  responseHeaders.set('x-accesshub-configured-usage-units', String(target.usageUnits))
  responseHeaders.set('x-accesshub-allowance-source', reservation.allowanceSource)
  return respond(new Response(upstream.body, { status: upstream.status, headers: responseHeaders }), { upstreamStatus: upstream.status, chargedUsageUnits: unitsCharged, allowanceSource: reservation.allowanceSource, errorCode: upstream.status >= 300 ? 'upstream_response' : null, outcome: upstream.status >= 200 && upstream.status < 300 ? 'success' : 'upstream_error' })
}

export const GET = gateway
export const POST = gateway
export const PUT = gateway
export const PATCH = gateway
export const DELETE = gateway
