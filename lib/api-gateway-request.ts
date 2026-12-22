import { applyServiceQueryAuth, joinServiceUrl, serviceAuthHeaders, type ServiceAuthType, type ServiceParameter } from './api-services.ts'
import { GATEWAY_API_KEY_QUERY_PARAM } from './gateway-auth.ts'

export const DEFAULT_GATEWAY_MAX_BODY_BYTES = 10 * 1024 * 1024
const RESERVED_HEADERS = new Set(['authorization', 'host', 'cookie', 'set-cookie', 'connection', 'content-length', 'transfer-encoding', 'x-request-id'])

export type PreparedUpstreamRequest =
  | { ok: true; url: URL; headers: Headers; body: string | ArrayBuffer | undefined }
  | { ok: false; error: string; status: 400 | 413 | 503; code: 'invalid_request' | 'request_too_large' | 'service_misconfigured' }

export function gatewayMaxBodyBytes(value = process.env.GATEWAY_MAX_BODY_BYTES) {
  const configured = Number(value)
  return Number.isSafeInteger(configured) && configured > 0 ? configured : DEFAULT_GATEWAY_MAX_BODY_BYTES
}

const invalid = (error: string) => ({ ok: false, error, status: 400, code: 'invalid_request' }) as const

/** Reads at most `limit` bytes so a caller cannot exhaust the process memory. Returns null when the body is larger. */
async function readLimitedBody(request: Request, limit: number): Promise<ArrayBuffer | null> {
  if (Number(request.headers.get('content-length')) > limit) return null
  if (!request.body) return new ArrayBuffer(0)
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  const body = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength }
  return body.buffer
}

export async function prepareUpstreamRequest(request: Request, baseUrl: string, path: string, parameters: ServiceParameter[], authType: ServiceAuthType, encryptedAuth: string | null, configuredAccept = '', maxBodyBytes = gatewayMaxBodyBytes()): Promise<PreparedUpstreamRequest> {
  let target: URL
  let outboundHeaders: Headers
  try {
    target = joinServiceUrl(baseUrl, path)
    outboundHeaders = serviceAuthHeaders(authType, encryptedAuth)
    applyServiceQueryAuth(target, authType, encryptedAuth)
  } catch (error) {
    // The caller cannot fix this, and the reason may describe the deployment.
    console.error('[gateway] service configuration is unusable', error instanceof Error ? error.message : error)
    return { ok: false, error: '服务配置异常，请联系管理员', status: 503, code: 'service_misconfigured' }
  }
  try {
    const incoming = new URL(request.url)
    const contentType = request.headers.get('content-type')
    const accept = configuredAccept || request.headers.get('accept')
    if (contentType) outboundHeaders.set('content-type', contentType)
    if (accept) outboundHeaders.set('accept', accept)
    const rawBody = ['GET', 'HEAD'].includes(request.method) ? undefined : await readLimitedBody(request, maxBodyBytes)
    if (rawBody === null) return { ok: false, error: `请求 Body 不能超过 ${maxBodyBytes} 字节`, status: 413, code: 'request_too_large' }
    let jsonBody: Record<string, unknown> | null = null
    if (parameters.some((item) => item.location === 'body') && request.method !== 'GET') {
      if (!contentType?.includes('application/json')) return invalid('此 API 的 Body 参数要求 application/json')
      jsonBody = parseJson(rawBody) as Record<string, unknown> | null
      if (!jsonBody || typeof jsonBody !== 'object' || Array.isArray(jsonBody)) return invalid('请求 Body 必须是 JSON 对象')
    }
    for (const parameter of parameters) {
      if (parameter.location === 'body' && request.method === 'GET') continue
      let raw: unknown
      if (parameter.location === 'body') raw = jsonBody?.[parameter.name]
      else if (parameter.location === 'header') raw = request.headers.get(parameter.name)
      else {
        // Path parameters are also read from the query string, so the caller's own key must stay reserved here.
        if (parameter.name.toLowerCase() === GATEWAY_API_KEY_QUERY_PARAM) return invalid(`参数 ${parameter.name} 由网关保留`)
        raw = incoming.searchParams.get(parameter.name)
      }
      if (parameter.required && (raw == null || raw === '')) return invalid(`缺少必填参数：${parameter.name}`)
      if (raw == null || raw === '') continue
      if (!matchesType(raw, parameter.dataType)) return invalid(`参数 ${parameter.name} 必须是 ${parameter.dataType}`)
      if (parameter.location === 'path') {
        const markers = [`{${parameter.name}}`, `%7B${parameter.name}%7D`, `:${parameter.name}`]
        const marker = markers.find((candidate) => target.pathname.toLowerCase().includes(candidate.toLowerCase()))
        if (!marker) return invalid(`路径中缺少参数占位符：${parameter.name}`)
        const segment = String(raw)
        // The URL parser resolves dot segments, which would move the request to another upstream path.
        if (segment === '.' || segment === '..') return invalid(`路径参数 ${parameter.name} 的值无效`)
        const segments = target.pathname.split('/').length
        target.pathname = target.pathname.replace(marker, () => encodeURIComponent(segment))
        if (target.pathname.split('/').length !== segments) return invalid(`路径参数 ${parameter.name} 的值无效`)
      } else if (parameter.location === 'header') {
        const normalized = parameter.name.toLowerCase()
        if (RESERVED_HEADERS.has(normalized) || normalized.startsWith('x-accesshub-') || outboundHeaders.has(parameter.name)) return invalid(`Header ${parameter.name} 由网关保留`)
        outboundHeaders.set(parameter.name, String(raw))
      } else if (parameter.location === 'query') {
        if (target.searchParams.has(parameter.name)) return invalid(`Query 参数 ${parameter.name} 由网关保留`)
        target.searchParams.append(parameter.name, String(raw))
      }
    }
    const bodyParameters = parameters.filter((item) => item.location === 'body')
    const filteredBody = jsonBody && bodyParameters.length ? Object.fromEntries(bodyParameters.filter((item) => jsonBody?.[item.name] !== undefined).map((item) => [item.name, jsonBody?.[item.name]])) : null
    const body = rawBody === undefined ? undefined : filteredBody ? JSON.stringify(filteredBody) : rawBody
    return { ok: true, url: target, headers: outboundHeaders, body }
  } catch (error) {
    console.error('[gateway] failed to build the upstream request', error instanceof Error ? error.message : error)
    return invalid('无法构造上游请求')
  }
}

function parseJson(body: ArrayBuffer | undefined): unknown {
  try { return JSON.parse(new TextDecoder().decode(body)) } catch { return null }
}

function matchesType(value: unknown, type: ServiceParameter['dataType']) {
  if (type === 'string') return typeof value === 'string'
  if (type === 'number') return typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)))
  if (type === 'boolean') return typeof value === 'boolean' || value === 'true' || value === 'false'
  if (typeof value === 'object') return true
  if (typeof value !== 'string') return false
  try { JSON.parse(value); return true } catch { return false }
}
