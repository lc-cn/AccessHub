import { createHash } from 'node:crypto'
import { parseServiceApiInput, serviceApiMethods, type ServiceApiMethod, type ServiceParameter } from './api-services.ts'
import { GATEWAY_API_KEY_QUERY_PARAM } from './gateway-auth.ts'
import type { ChargeRule } from './gateway-billing.ts'

export const MAX_OPENAPI_DOCUMENT_BYTES = 2 * 1024 * 1024
export const MAX_OPENAPI_OPERATIONS = 200
export const MAX_OPENAPI_PARAMETERS = 100

const MAX_REF_DEPTH = 32
const MAX_SCHEMA_DEPTH = 24
const MAX_OPERATION_WORK = 5000
const MAX_NAME_LENGTH = 120
const MAX_DESCRIPTION_LENGTH = 5000
const MAX_PARAMETER_DESCRIPTION_LENGTH = 1000
const MAX_CODE_LENGTH = 64

// Mirrors the headers prepareUpstreamRequest refuses or sets itself.
const reservedHeaders = new Set(['authorization', 'host', 'cookie', 'set-cookie', 'content-type', 'accept', 'content-length', 'connection', 'transfer-encoding'])
const unsupportedMethods = new Set(['head', 'options', 'trace'])
const pathItemFields = new Set(['$ref', 'summary', 'description', 'servers', 'parameters'])

type JsonObject = Record<string, unknown>
type DataType = ServiceParameter['dataType']
type ParsedApi = Extract<ReturnType<typeof parseServiceApiInput>, { ok: true }>['value']

export type OpenApiImportOptions = {
  usageUnits: number
  chargeOn?: ChargeRule
  timeoutMs: number
  enabled?: boolean
  /** Names injected by the service's own upstream auth; the gateway rejects callers that send them. */
  authHeader?: string
  authQuery?: string
}
export type OpenApiImportEntry = { api: ParsedApi; warnings: string[] }
export type OpenApiSkippedEntry = { method: string; path: string; operationId: string; reason: string }
export type OpenApiConversion = {
  document: { version: string; title: string; servers: string[] }
  entries: OpenApiImportEntry[]
  skipped: OpenApiSkippedEntry[]
  warnings: string[]
}
export type OpenApiImportRequest = { mode: 'preview' | 'import'; document: string; codes: string[]; usageUnits: number; chargeOn: ChargeRule; timeoutMs: number; enabled: boolean }
type Result<T> = { ok: true; value: T } | { ok: false; error: string }

/** Aborts a single operation; the message becomes its skip reason. */
class SkipOperation extends Error {}

export function parseOpenApiImportRequest(body: unknown): Result<OpenApiImportRequest> {
  if (!isObject(body)) return { ok: false, error: '请求格式无效' }
  if (body.mode !== 'preview' && body.mode !== 'import') return { ok: false, error: '导入模式无效' }
  if (typeof body.document !== 'string' || !body.document.trim()) return { ok: false, error: '请粘贴或上传 OpenAPI JSON 文档' }
  // Number('') and Number(null) are 0, which would silently make every imported API free.
  if (typeof body.usageUnits !== 'number' || typeof body.timeoutMs !== 'number') return { ok: false, error: '请填写默认计费次数和超时时间' }
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') return { ok: false, error: '启用状态无效' }
  const defaults = parseServiceApiInput({ code: 'probe', name: 'probe', path: '/', methods: ['GET'], parameters: [], usageUnits: body.usageUnits, chargeOn: body.chargeOn, timeoutMs: body.timeoutMs })
  if (!defaults.ok) return defaults
  let codes: string[] = []
  if (body.mode === 'import') {
    if (!Array.isArray(body.codes) || body.codes.length === 0 || body.codes.some((code) => typeof code !== 'string')) return { ok: false, error: '请至少选择一个要导入的 API' }
    if (body.codes.length > MAX_OPENAPI_OPERATIONS) return { ok: false, error: `一次最多导入 ${MAX_OPENAPI_OPERATIONS} 个 API` }
    codes = [...new Set(body.codes as string[])]
  }
  return { ok: true, value: { mode: body.mode, document: body.document, codes, usageUnits: defaults.value.usageUnits, chargeOn: defaults.value.chargeOn, timeoutMs: defaults.value.timeoutMs, enabled: body.enabled === true } }
}

/** Converts a document without performing any I/O. External references are never fetched. */
export function convertOpenApiDocument(source: string, options: OpenApiImportOptions): Result<OpenApiConversion> {
  if (Buffer.byteLength(source, 'utf8') > MAX_OPENAPI_DOCUMENT_BYTES) return { ok: false, error: 'OpenAPI 文档不能超过 2 MB，请拆分后再导入' }
  const text = source.replace(/^\uFEFF/, '').trim()
  if (!text) return { ok: false, error: '请粘贴或上传 OpenAPI JSON 文档' }
  let root: unknown
  try { root = JSON.parse(text) } catch {
    return { ok: false, error: /^[{[]/.test(text) ? '文档不是有效的 JSON，请检查格式' : '仅支持 JSON 格式；如果是 YAML 文档，请先转换为 JSON 再导入' }
  }
  if (!isObject(root)) return { ok: false, error: 'OpenAPI 文档必须是 JSON 对象' }
  if (root.swagger !== undefined) return { ok: false, error: '不支持 Swagger 2.0，请先转换为 OpenAPI 3.0 或 3.1' }
  const version = typeof root.openapi === 'string' ? root.openapi : ''
  if (!/^3\.[01](\.|$)/.test(version)) return { ok: false, error: '仅支持 OpenAPI 3.0 或 3.1 文档' }
  if (root.paths !== undefined && !isObject(root.paths)) return { ok: false, error: '文档的 paths 必须是对象' }

  const operations: { method: string; path: string; item: JsonObject; operation: unknown }[] = []
  const skipped: OpenApiSkippedEntry[] = []
  const tooMany = { ok: false, error: `文档中的操作超过 ${MAX_OPENAPI_OPERATIONS} 个，请拆分后再导入` } as const
  for (const [path, rawItem] of Object.entries(root.paths ?? {})) {
    if (path.startsWith('x-')) continue
    try {
      const item = new Resolver(root, version).object(rawItem, '路径定义')
      for (const [key, operation] of Object.entries(item)) {
        if (pathItemFields.has(key) || key.startsWith('x-')) continue
        const method = key.toUpperCase()
        if (key === key.toLowerCase() && serviceApiMethods.includes(method as ServiceApiMethod)) operations.push({ method, path, item, operation })
        else skipped.push({ method, path, operationId: operationIdOf(operation), reason: unsupportedMethods.has(key) ? `网关不支持 ${method} 方法` : `无法识别的路径字段 ${key}` })
        if (operations.length + skipped.length > MAX_OPENAPI_OPERATIONS) return tooMany
      }
    } catch (error) {
      if (!(error instanceof SkipOperation)) throw error
      skipped.push({ method: '*', path, operationId: '', reason: error.message })
      if (operations.length + skipped.length > MAX_OPENAPI_OPERATIONS) return tooMany
    }
  }

  const codes = assignCodes(operations.map(({ method, path, operation }) => ({ method, path, operationId: operationIdOf(operation) })))
  const entries: OpenApiImportEntry[] = []
  operations.forEach(({ method, path, item, operation }, index) => {
    try {
      entries.push(convertOperation(root, version, { method, path, item, operation }, codes[index], options))
    } catch (error) {
      if (!(error instanceof SkipOperation)) throw error
      skipped.push({ method, path, operationId: operationIdOf(operation), reason: error.message })
    }
  })

  const info = isObject(root.info) ? root.info : {}
  const servers = serverUrls(root.servers)
  const warnings: string[] = []
  if (servers.length) warnings.push('文档中的 servers 不会写入服务配置，请确认服务 Base URL 与其一致（包括路径前缀）')
  if (root.security !== undefined || (isObject(root.components) && isObject(root.components.securitySchemes))) warnings.push('文档中的鉴权方案不会导入，上游鉴权以服务配置为准')
  if (isObject(root.webhooks) && Object.keys(root.webhooks).length) warnings.push(`已忽略 ${Object.keys(root.webhooks).length} 个 webhooks，它们不是可调用端点`)
  return { ok: true, value: { document: { version, title: textOf(info.title).slice(0, 200), servers }, entries, skipped, warnings } }
}

function convertOperation(root: JsonObject, version: string, source: { method: string; path: string; item: JsonObject; operation: unknown }, assigned: { code: string; adjusted: boolean }, options: OpenApiImportOptions): OpenApiImportEntry {
  const { method, path, item } = source
  if (!isObject(source.operation)) throw new SkipOperation('操作定义不是对象')
  const operation = source.operation
  const resolver = new Resolver(root, version)
  const warnings: string[] = []
  const warn = (message: string) => { if (!warnings.includes(message)) warnings.push(message) }
  const placeholders = pathPlaceholders(path)

  if (assigned.adjusted) warn('编码与其他操作重复，已追加固定后缀')
  if (operation.deprecated === true) warn('文档已将此操作标记为弃用')
  if (operation.servers !== undefined || item.servers !== undefined) warn('此操作声明了独立的 servers，导入后仍使用服务 Base URL')
  if (operation.callbacks !== undefined) warn('callbacks 不会导入')

  const parameters = convertParameters(resolver, item.parameters, operation.parameters, placeholders, options, warn)
  let requestBodyExample = ''
  if (operation.requestBody !== undefined) {
    const body = resolver.object(operation.requestBody, '请求体')
    if (method === 'GET') {
      if (body.required === true) throw new SkipOperation('网关不会转发 GET 请求体，但此操作要求必填请求体')
      warn('网关不会转发 GET 请求体，已忽略')
    } else {
      const converted = convertBody(resolver, body, MAX_OPENAPI_PARAMETERS - parameters.length, warn)
      parameters.push(...converted.parameters)
      requestBodyExample = converted.example
    }
  }

  const operationId = operationIdOf(operation)
  const fullName = (textOf(operation.summary) || textOf(item.summary) || operationId || `${method} ${path}`).replace(/\s+/g, ' ')
  if (fullName.length > MAX_NAME_LENGTH) warn(`名称超过 ${MAX_NAME_LENGTH} 字，已截断`)
  const parsed = parseServiceApiInput({
    code: assigned.code,
    name: fullName.slice(0, MAX_NAME_LENGTH).toWellFormed(),
    description: limited(textOf(operation.description) || textOf(item.description), MAX_DESCRIPTION_LENGTH, 'API 说明', warn),
    path,
    methods: [method],
    accept: '',
    requestBodyExample,
    parameters,
    usageUnits: options.usageUnits,
    chargeOn: options.chargeOn,
    timeoutMs: options.timeoutMs,
    enabled: options.enabled === true,
  })
  if (!parsed.ok) throw new SkipOperation(parsed.error)
  return { api: parsed.value, warnings }
}

/** The gateway substitutes both {name} and :name, once each, so any other shape would build a wrong URL. */
function pathPlaceholders(path: string) {
  if (!path.startsWith('/') || path.startsWith('//')) throw new SkipOperation('路径必须以单个 / 开头')
  if (/[?#\\\s\u0000-\u001f]/.test(path)) throw new SkipOperation('路径包含网关无法原样转发的字符（?、#、反斜杠或空白）')
  if (path.split('/').some((segment) => /^(\.|%2e){1,2}$/i.test(segment))) throw new SkipOperation('路径不能包含 . 或 .. 段')
  const names = [...path.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1])
  const literal = path.replace(/\{[^{}]*\}/g, '{}')
  if (/[{}]/.test(literal.replaceAll('{}', '')) || names.some((name) => !isParameterName(name))) throw new SkipOperation('路径占位符格式或名称不受网关支持')
  if (/:[A-Za-z0-9_.-]/.test(literal)) throw new SkipOperation('路径中的冒号后缀会被网关识别为占位符，无法原样转发')
  if (new Set(names.map((name) => name.toLowerCase())).size !== names.length) throw new SkipOperation('路径中存在重复占位符，网关只会替换第一个')
  // The gateway reads path values from the query string, where this name carries the caller's API key.
  if (names.includes(GATEWAY_API_KEY_QUERY_PARAM)) throw new SkipOperation(`Path 参数 ${GATEWAY_API_KEY_QUERY_PARAM} 与网关 API Key 参数同名，会泄露调用方密钥`)
  return names
}

function convertParameters(resolver: Resolver, shared: unknown, own: unknown, placeholders: string[], options: OpenApiImportOptions, warn: (message: string) => void) {
  const merged = new Map<string, JsonObject>()
  for (const list of [shared, own]) {
    if (list === undefined) continue
    if (!Array.isArray(list)) throw new SkipOperation('parameters 必须是数组')
    if (list.length > MAX_OPENAPI_PARAMETERS) throw new SkipOperation(`参数超过 ${MAX_OPENAPI_PARAMETERS} 个`)
    for (const raw of list) {
      const parameter = resolver.object(raw, '参数')
      const name = textOf(parameter.name)
      const location = textOf(parameter.in)
      if (!name || !location) throw new SkipOperation('存在缺少 name 或 in 的参数')
      merged.set(`${location}:${location === 'header' ? name.toLowerCase() : name}`, parameter)
    }
  }

  const result: ServiceParameter[] = []
  for (const parameter of merged.values()) {
    const name = textOf(parameter.name)
    const location = textOf(parameter.in)
    const lower = name.toLowerCase()
    const required = parameter.required === true
    // An optional parameter can be left out; without a required one every call would fail upstream.
    const drop = (reason: string) => {
      if (required) throw new SkipOperation(`必填参数 ${name} 无法导入：${reason}`)
      warn(`参数 ${name} 未导入：${reason}`)
    }
    if (location === 'cookie') { warn(`Cookie 参数 ${name} 未导入：网关不转发 Cookie${required ? '（文档标记为必填）' : ''}`); continue }
    if (location === 'header' && (reservedHeaders.has(lower) || lower.startsWith('x-accesshub-') || lower === options.authHeader?.toLowerCase())) { warn(`Header ${name} 未导入：由网关或服务鉴权保留`); continue }
    if (location === 'query' && name === options.authQuery) { warn(`Query 参数 ${name} 未导入：由服务鉴权自动注入`); continue }
    if (location === 'query' && lower === GATEWAY_API_KEY_QUERY_PARAM) { drop('名称由 AccessHub 网关保留'); continue }
    if (location !== 'path' && location !== 'query' && location !== 'header') { drop(`不支持的位置 ${location}`); continue }
    if (location === 'path' && !placeholders.includes(name)) { warn(`Path 参数 ${name} 未导入：路径中没有对应占位符`); continue }
    if (!isParameterName(name)) { drop('名称包含网关不支持的字符'); continue }
    if (location === 'query' && placeholders.includes(name)) { drop('与 Path 参数同名，网关无法区分两者的值'); continue }

    const { dataType, dropReason } = scalarType(resolver, parameter, name, location, warn)
    if (dropReason) { drop(dropReason); continue }
    if (location === 'path' && !required) warn(`Path 参数 ${name} 未标记必填，已按必填导入`)
    if (parameter.allowEmptyValue === true) warn(`参数 ${name} 允许空值，但网关不会转发空值`)
    result.push({ name, location, dataType, required: location === 'path' || required, description: describe(resolver, parameter, parameter.schema, name, warn) })
  }
  for (const name of placeholders) {
    if (result.some((item) => item.location === 'path' && item.name === name)) continue
    warn(`文档未声明 Path 参数 ${name}，已按必填字符串补充`)
    result.push({ name, location: 'path', dataType: 'string', required: true, description: '' })
  }
  return result
}

/** Query, header and path values always reach the gateway as text, so "string" is the lossless fallback. */
function scalarType(resolver: Resolver, parameter: JsonObject, name: string, location: string, warn: (message: string) => void): { dataType: DataType; dropReason?: string } {
  if (parameter.content !== undefined) {
    const json = isObject(parameter.content) && Object.keys(parameter.content).some((type) => mediaType(type) === 'application/json')
    return { dataType: json ? 'json' : 'string' }
  }
  const types = resolver.types(parameter.schema)
  const style = textOf(parameter.style) || (location === 'query' ? 'form' : 'simple')
  if (location === 'path' && style !== 'simple') warn(`Path 参数 ${name} 使用 ${style} 序列化，调用方需自行按该格式传值`)
  if (types?.has('json')) {
    const explode = typeof parameter.explode === 'boolean' ? parameter.explode : style === 'form'
    if (location === 'query' && (style === 'deepObject' || (explode && resolver.isKind(parameter.schema, 'object')))) return { dataType: 'string', dropReason: '网关不支持对象展开为多个 Query 参数' }
    if (location === 'query' && explode) warn(`Query 参数 ${name} 是可重复数组，网关只会转发第一个值`)
    else warn(`参数 ${name} 是数组或对象，已按字符串导入，调用方需按文档的 ${style} 格式传值`)
    return { dataType: 'string' }
  }
  if (types?.size === 1) return { dataType: [...types][0] }
  if (!types) warn(`参数 ${name} 的类型无法确定，已按字符串导入`)
  return { dataType: 'string' }
}

/**
 * Configured body fields make the gateway require a JSON object and drop everything undeclared.
 * Whenever the fields cannot describe the whole body, none are emitted and the raw body passes through.
 */
function convertBody(resolver: Resolver, body: JsonObject, capacity: number, warn: (message: string) => void): { parameters: ServiceParameter[]; example: string } {
  const content = isObject(body.content) ? body.content : {}
  const mediaTypes = Object.keys(content)
  const key = mediaTypes.find((type) => mediaType(type) === 'application/json')
  const raw = (reason: string, example = '') => { warn(`${reason}；未生成 Body 字段，请求体将原样转发且不做校验`); return { parameters: [], example } }
  if (!key) return raw(mediaTypes.length ? `请求体类型为 ${mediaTypes.slice(0, 5).join('、').slice(0, 200)}，不是 application/json` : '请求体没有声明内容类型')

  const media = resolver.object(content[key], '请求体内容')
  const example = bodyExample(resolver, media, warn)
  const shape = resolver.properties(media.schema)
  if (!shape) return raw('请求体不是可展开的 JSON 对象', example)
  if (shape.open) return raw('请求体允许未声明的附加字段', example)
  if (shape.properties.size === 0) return raw('请求体没有声明顶层字段', example)
  if (shape.properties.size > capacity) return raw(`请求体字段过多（参数总数上限 ${MAX_OPENAPI_PARAMETERS}）`, example)

  const parameters: ServiceParameter[] = []
  const pending: string[] = []
  const names = new Set<string>()
  for (const [name, schema] of shape.properties) {
    if (resolver.flag(schema, 'readOnly')) { pending.push(`Body 字段 ${name} 为只读，未导入`); continue }
    if (!isParameterName(name)) return raw(`Body 字段 ${name.slice(0, 80)} 的名称不受网关支持`, example)
    if (names.has(name.toLowerCase())) return raw(`Body 字段 ${name} 仅大小写不同`, example)
    names.add(name.toLowerCase())
    const types = resolver.types(schema)
    // Unlike query values, body values keep their JSON type, so a union has no safe data type.
    if (types?.size !== 1) return raw(`Body 字段 ${name} 的类型不唯一或无法确定`, example)
    const required = shape.required.has(name)
    if (required && resolver.nullable(schema)) return raw(`必填 Body 字段 ${name} 允许 null，网关会将其视为缺失`, example)
    parameters.push({ name, location: 'body', dataType: [...types][0], required, description: describe(resolver, {}, schema, name, (message) => pending.push(message)) })
  }
  for (const name of shape.required) if (!shape.properties.has(name)) return raw(`必填 Body 字段 ${name.slice(0, 80)} 没有定义`, example)
  if (!parameters.length) return raw('请求体没有可写入的顶层字段', example)
  pending.forEach(warn)
  if (mediaTypes.length > 1) warn('请求体支持多种类型，导入后仅接受 application/json')
  if (body.required !== true) warn('文档中请求体为可选，导入后调用方必须发送 JSON 对象')
  return { parameters, example }
}

function bodyExample(resolver: Resolver, media: JsonObject, warn: (message: string) => void) {
  let value = media.example
  if (value === undefined && isObject(media.examples)) {
    const first = Object.values(media.examples)[0]
    if (first !== undefined) value = resolver.object(first, '请求体示例').value
  }
  if (value === undefined) value = resolver.example(media.schema)
  if (value === undefined) return ''
  const text = JSON.stringify(value, null, 2)
  if (text.length <= 20000) return text
  warn('请求体示例超过 20000 字，未导入')
  return ''
}

function describe(resolver: Resolver, parameter: JsonObject, schema: unknown, name: string, warn: (message: string) => void) {
  return limited(textOf(parameter.description) || resolver.description(schema), MAX_PARAMETER_DESCRIPTION_LENGTH, `参数 ${name} 的说明`, warn)
}

type ObjectShape = { properties: Map<string, unknown>; required: Set<string>; open: boolean }

/** Local-reference and schema reader for one operation, bounded by depth and by total work. */
class Resolver {
  private work = 0
  private readonly root: JsonObject
  private readonly version: string

  constructor(root: JsonObject, version: string) { this.root = root; this.version = version }

  private spend(amount = 1) {
    this.work += amount
    if (this.work > MAX_OPERATION_WORK) throw new SkipOperation('定义过于复杂，超出展开上限')
  }

  object(value: unknown, label: string): JsonObject {
    const resolved = this.follow(value)
    if (!isObject(resolved)) throw new SkipOperation(`${label}不是有效对象`)
    return resolved
  }

  private follow(value: unknown): unknown {
    const seen = new Set<string>()
    let current = value
    let description: unknown
    let summary: unknown
    while (isObject(current) && typeof current.$ref === 'string') {
      const ref = current.$ref
      const label = ref.slice(0, 200)
      if (seen.has(ref) || seen.size >= MAX_REF_DEPTH) throw new SkipOperation(`$ref 循环引用或层级过深：${label}`)
      seen.add(ref)
      if (this.version.startsWith('3.1')) { description ??= current.description; summary ??= current.summary }
      current = this.lookup(ref, label)
    }
    if (!isObject(current) || (description === undefined && summary === undefined)) return current
    return { ...current, ...(description === undefined ? {} : { description }), ...(summary === undefined ? {} : { summary }) }
  }

  private lookup(ref: string, label: string): unknown {
    if (ref !== '#' && !ref.startsWith('#/')) throw new SkipOperation(`不支持外部 $ref：${label}`)
    let pointer: string
    try { pointer = decodeURIComponent(ref.slice(1)) } catch { throw new SkipOperation(`$ref 格式无效：${label}`) }
    let current: unknown = this.root
    for (const token of pointer.split('/').slice(1)) {
      this.spend()
      const key = token.replaceAll('~1', '/').replaceAll('~0', '~')
      if ((!isObject(current) && !Array.isArray(current)) || !Object.hasOwn(current, key)) throw new SkipOperation(`$ref 指向的内容不存在：${label}`)
      current = (current as JsonObject)[key]
    }
    return current
  }

  /** Resolves a schema; OpenAPI 3.1 constraints beside a $ref apply in addition to its target. */
  private schema(value: unknown, depth: number): JsonObject | null {
    this.spend()
    if (depth > MAX_SCHEMA_DEPTH) throw new SkipOperation('Schema 循环组合或层级过深')
    if (!isObject(value)) return null
    if (typeof value.$ref === 'string' && this.version.startsWith('3.1')) {
      const { $ref, ...siblings } = value
      const constrained = Object.keys(siblings).some((key) => !['description', 'summary', 'title', '$comment'].includes(key))
      if (constrained) return { ...(typeof siblings.description === 'string' ? { description: siblings.description } : {}), allOf: [{ $ref }, siblings] }
    }
    const resolved = this.follow(value)
    return isObject(resolved) ? resolved : null
  }

  /** Gateway data types the schema accepts, ignoring null. Returns null when they cannot be determined. */
  types(value: unknown, depth = 0): Set<DataType> | null {
    const kinds = this.kinds(value, depth)
    if (!kinds) return null
    kinds.delete('null')
    if (!kinds.size) return null
    return new Set([...kinds].map((kind) => kind === 'string' || kind === 'number' || kind === 'boolean' ? kind : 'json'))
  }

  nullable(value: unknown) { return this.kinds(value, 0)?.has('null') ?? true }
  isKind(value: unknown, kind: string) { return this.kinds(value, 0)?.has(kind) ?? false }

  private kinds(value: unknown, depth: number): Set<string> | null {
    const schema = this.schema(value, depth)
    if (!schema) return null
    let result: Set<string> | null = null
    const narrow = (next: Set<string> | null) => { if (next) result = result ? new Set([...result].filter((kind) => next.has(kind))) : next }
    if (typeof schema.type === 'string') narrow(new Set([schema.type === 'integer' ? 'number' : schema.type]))
    else if (Array.isArray(schema.type)) narrow(new Set(schema.type.map((type) => type === 'integer' ? 'number' : String(type))))
    if (schema.nullable === true && result) (result as Set<string>).add('null')
    if (Array.isArray(schema.enum) && schema.enum.length) { this.spend(schema.enum.length); narrow(new Set(schema.enum.map(kindOf))) }
    if (schema.const !== undefined) narrow(new Set([kindOf(schema.const)]))
    if (Array.isArray(schema.allOf)) for (const member of schema.allOf) narrow(this.kinds(member, depth + 1))
    for (const members of [schema.anyOf, schema.oneOf]) {
      if (!Array.isArray(members) || !members.length) continue
      const parts = members.map((member) => this.kinds(member, depth + 1))
      if (parts.every((part) => part !== null)) narrow(new Set(parts.flatMap((part) => [...part!])))
    }
    if (!result && isObject(schema.properties)) result = new Set(['object'])
    if (!result && schema.items !== undefined) result = new Set(['array'])
    if (result && schema.nullable === true && !schema.enum) (result as Set<string>).add('null')
    return result
  }

  /** Merged top-level properties, or null when the schema is not one plain object. */
  properties(value: unknown, depth = 0): ObjectShape | null {
    const schema = this.schema(value, depth)
    if (!schema) return null
    const kinds = this.kinds(schema, depth)
    if (kinds ? kinds.size !== 1 || !kinds.has('object') : depth === 0) return null
    const shape: ObjectShape = { properties: new Map(), required: new Set(), open: false }
    const merge = (next: ObjectShape) => {
      this.spend(next.properties.size + next.required.size)
      // Two members describing one field both apply, so keep both constraints.
      next.properties.forEach((property, name) => shape.properties.set(name, shape.properties.has(name) ? { allOf: [shape.properties.get(name), property] } : property))
      next.required.forEach((name) => shape.required.add(name))
      shape.open ||= next.open
    }
    if (schema.properties !== undefined) {
      if (!isObject(schema.properties)) return null
      const properties = Object.entries(schema.properties)
      this.spend(properties.length)
      properties.forEach(([name, property]) => shape.properties.set(name, property))
    }
    if (Array.isArray(schema.required)) {
      this.spend(schema.required.length)
      schema.required.forEach((name) => { if (typeof name === 'string') shape.required.add(name) })
    }
    // Absent additionalProperties technically allows more fields, but conventionally documents a closed list.
    if (schema.additionalProperties === true || isObject(schema.additionalProperties) || isObject(schema.patternProperties)) shape.open = true
    if (Array.isArray(schema.allOf)) for (const member of schema.allOf) {
      const next = this.properties(member, depth + 1)
      if (!next) return null
      merge(next)
    }
    for (const members of [schema.anyOf, schema.oneOf]) {
      if (!Array.isArray(members)) continue
      if (members.length !== 1) return null
      const next = this.properties(members[0], depth + 1)
      if (!next) return null
      merge(next)
    }
    return shape
  }

  /** Reads an annotation from a schema or, as in the common allOf-wrapped $ref, from its members. */
  private annotation(value: unknown, key: string, depth = 0): unknown {
    const schema = this.schema(value, depth)
    if (!schema) return undefined
    if (schema[key] !== undefined) return schema[key]
    if (Array.isArray(schema.allOf)) for (const member of schema.allOf) {
      const found = this.annotation(member, key, depth + 1)
      if (found !== undefined) return found
    }
    return undefined
  }

  flag(schema: unknown, key: string) { return this.annotation(schema, key) === true }
  description(schema: unknown) { return textOf(this.annotation(schema, 'description')) }
  example(schema: unknown) {
    const example = this.annotation(schema, 'example')
    if (example !== undefined) return example
    const examples = this.annotation(schema, 'examples')
    return Array.isArray(examples) ? examples[0] : undefined
  }
}

/** Collision suffixes depend only on method + path, never on the order of the document. */
function assignCodes(operations: { method: string; path: string; operationId: string }[]) {
  const bases = operations.map(({ method, path, operationId }) => normalizeCode(operationId) || normalizeCode(`${method}-${path}`) || method.toLowerCase())
  const identities = operations.map(({ method, path }) => `${method} ${path}`)
  const order = operations.map((_, index) => index).sort((a, b) => identities[a] < identities[b] ? -1 : 1)
  const taken = new Set(bases)
  const owners = new Set<string>()
  const result: { code: string; adjusted: boolean }[] = []
  for (const index of order) {
    const base = bases[index]
    if (!owners.has(base)) { owners.add(base); result[index] = { code: base, adjusted: false }; continue }
    const digest = createHash('sha256').update(identities[index]).digest('hex')
    let length = 8
    let code = withSuffix(base, digest.slice(0, length))
    while (taken.has(code) && length < 40) code = withSuffix(base, digest.slice(0, ++length))
    taken.add(code)
    result[index] = { code, adjusted: true }
  }
  return result
}

function normalizeCode(value: string) {
  const code = value.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-_]+|[-_]+$/g, '')
  if (code.length < 2) return ''
  // A bare cut could merge two long names, so keep the full name's hash.
  return code.length <= MAX_CODE_LENGTH ? code : withSuffix(code, createHash('sha256').update(value).digest('hex').slice(0, 8))
}

function withSuffix(base: string, suffix: string) { return `${base.slice(0, MAX_CODE_LENGTH - suffix.length - 1).replace(/[-_]+$/, '')}-${suffix}` }
function isObject(value: unknown): value is JsonObject { return typeof value === 'object' && value !== null && !Array.isArray(value) }
/** PostgreSQL rejects NUL and lone surrogates, and one bad string would fail the whole batch. */
function textOf(value: unknown) { return typeof value === 'string' ? value.replaceAll('\0', '').toWellFormed().trim() : '' }
function operationIdOf(operation: unknown) { return isObject(operation) ? textOf(operation.operationId).slice(0, 300) : '' }
function isParameterName(name: string) { return /^[A-Za-z0-9_.-]+$/.test(name) }
function mediaType(value: string) { return value.split(';', 1)[0].trim().toLowerCase() }
function kindOf(value: unknown) { return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value }
function limited(value: string, max: number, label: string, warn: (message: string) => void) {
  if (value.length <= max) return value
  warn(`${label}超过 ${max} 字，已截断`)
  return value.slice(0, max).toWellFormed()
}
function serverUrls(value: unknown) {
  return Array.isArray(value) ? value.slice(0, 5).flatMap((server) => isObject(server) && typeof server.url === 'string' ? [server.url.slice(0, 300)] : []) : []
}
