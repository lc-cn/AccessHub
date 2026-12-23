'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, Braces, Clock3, Coins, FlaskConical, Gauge, ServerCog, Waypoints } from 'lucide-react'
import type { ServiceParameter } from './types'
import { requestWorkspaceRefresh, useWorkspaceRefresh } from './workspace-data'
import { BackLink, SearchField } from './ui'
import { requestJson } from '@/lib/http-client'
import { MarkdownIntroduction } from './markdown-introduction'

type CatalogApi = { code: string; name: string; description: string; methods: string[]; accept: string; requestBodyExample: string; path: string; parameters: ServiceParameter[]; usageUnits: number; chargeOn: '200' | '2xx' }
type CatalogService = { code: string; name: string; description: string; introduce: string; apis: CatalogApi[] }
type TestResult = { status: number; statusText: string; durationMs: number; usageUnits: string | null; contentType: string; body: string }

export function ServiceCatalog({ mode, resourceId }: { mode: 'list' | 'service' | 'api'; resourceId?: string }) {
  const [services, setServices] = useState<CatalogService[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [serviceCode, apiCode] = mode === 'api' ? String(resourceId || '').split(':', 2) : [resourceId, undefined]
  const service = useMemo(() => services.find((item) => item.code === serviceCode) ?? null, [serviceCode, services])
  const api = useMemo(() => service?.apis.find((item) => item.code === apiCode) ?? null, [apiCode, service])
  const load = useCallback(async () => { try { const data = await requestJson<{ services: CatalogService[] }>('/api/services', { cache: 'no-store' }); setServices(data.services); setError('') } catch (reason) { setError(reason instanceof Error ? reason.message : '服务目录读取失败') } finally { setLoading(false) } }, [])
  useEffect(() => { void load() }, [load])
  useWorkspaceRefresh(load)

  if (loading) return <CatalogSkeleton/>
  if (error) return <Message title="暂时无法读取服务" detail={error} action={<button onClick={() => void load()} className="btn btn-secondary">重试</button>}/>
  if (mode === 'service' && !service) return <Message title="服务不存在" detail="它可能已经停用，或服务编码已经发生变化。" action={<Link href="/services" className="btn btn-secondary">返回服务中心</Link>}/>
  if (mode === 'api' && (!service || !api)) return <Message title="API 不存在" detail="它可能已经停用，或所属服务已经发生变化。" action={<Link href="/services" className="btn btn-secondary">返回服务中心</Link>}/>
  if (mode === 'service') return <ServiceDetail service={service!}/>
  if (mode === 'api') return <ApiDetail service={service!} api={api!}/>

  const visible = services.filter((item) => !query || `${item.code} ${item.name} ${item.description} ${item.introduce} ${item.apis.map((apiItem) => apiItem.name).join(' ')}`.toLowerCase().includes(query.toLowerCase()))
  return <section><div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]"><div className="dark deep-card p-7 text-white"><span className="grid size-11 place-items-center rounded-xl bg-foreground/10"><Waypoints size={20}/></span><p className="mt-8 text-xs font-medium text-primary">统一 API 网关</p><h2 className="mt-2 text-2xl font-semibold">选择服务，直接开始调用</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">AccessHub 负责额度校验和上游鉴权。你只需要使用当前会话，真实服务密钥不会进入浏览器。</p></div><div className="grid grid-cols-2 gap-3 lg:grid-cols-1"><Metric icon={<ServerCog size={16}/>} label="可用服务" value={services.length}/><Metric icon={<Braces size={16}/>} label="公开 API" value={services.reduce((sum, item) => sum + item.apis.length, 0)}/></div></div>
    <div className="mt-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-xs font-medium text-tone">服务目录</p><h3 className="mt-1 text-xl font-semibold">全部可调用服务</h3></div><div className="sm:w-80"><SearchField value={query} onChange={setQuery} placeholder="搜索服务或 API"/></div></div>
    {visible.length === 0 ? <div className="mt-4 soft-card p-12 text-center text-sm text-muted-foreground">{query ? '没有匹配的服务' : '管理员还没有发布可调用服务'}</div> : <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">{visible.map((item) => <Link key={item.code} href={`/services/${item.code}`} className="group soft-card p-6 transition hover:border-tone"><div className="flex items-start justify-between gap-4"><span className="grid size-10 place-items-center rounded-xl bg-tone-soft text-tone"><ServerCog size={18}/></span><span className="flex items-center gap-1 text-xs text-muted-foreground transition group-hover:text-primary">查看服务 <ArrowRight size={13}/></span></div><h3 className="mt-5 font-semibold">{item.name}</h3><code className="mt-1 block text-2xs text-primary">{item.code}</code><p className="mt-3 line-clamp-2 text-xs leading-5 text-muted-foreground">{item.description || '该服务暂未添加说明。'}</p><div className="mt-5 flex items-center gap-2 text-xs text-muted-foreground"><Braces size={13}/>{item.apis.length} 个可调用 API</div></Link>)}</div>}
  </section>
}

function ServiceDetail({ service }: { service: CatalogService }) {
  return <section><BackLink href="/services">返回服务中心</BackLink><div className="soft-card p-7"><div className="flex items-start gap-4"><span className="grid size-11 place-items-center rounded-xl bg-tone-soft text-tone"><ServerCog size={20}/></span><div><div className="flex items-center gap-2"><h2 className="text-2xl font-semibold">{service.name}</h2><code className="rounded bg-muted px-2 py-0.5 text-2xs text-muted-foreground">{service.code}</code></div><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{service.description || '该服务暂未添加说明。'}</p></div></div></div>{service.introduce && <article className="mt-5 soft-card p-7"><p className="mb-4 text-xs font-medium text-primary">服务介绍</p><MarkdownIntroduction value={service.introduce}/></article>}<div className="mt-7"><p className="text-xs font-medium text-tone">API 端点</p><h3 className="mt-1 text-xl font-semibold">选择一个 API 查看详情</h3><div className="mt-4 space-y-3">{service.apis.map((api) => <Link key={api.code} href={`/services/${service.code}/${api.code}`} className="grid grid-cols-1 gap-4 soft-card p-5 transition hover:border-tone sm:grid-cols-[auto_1fr_auto] sm:items-center"><MethodList values={api.methods}/><div className="min-w-0"><h4 className="truncate text-sm font-medium">{api.name}</h4><code className="mt-1 block truncate text-2xs text-muted-foreground">{api.path}</code><p className="mt-2 truncate text-xs text-muted-foreground">{api.description || '暂无说明'}</p></div><div className="flex items-center gap-3"><span className="inline-flex items-center gap-1 rounded-lg bg-warning-soft px-2.5 py-1.5 text-xs text-warning"><Coins size={12}/>{api.usageUnits === 0 ? '免费' : `${api.usageUnits} 次`}</span><ArrowRight size={15} className="text-muted-foreground"/></div></Link>)}</div></div></section>
}

function ApiDetail({ service, api }: { service: CatalogService; api: CatalogApi }) {
  return <section><BackLink href={`/services/${service.code}`}>返回 {service.name}</BackLink><div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_420px]"><div className="space-y-6"><article className="soft-card p-7"><div className="flex flex-wrap items-start justify-between gap-4"><div><div className="flex items-center gap-3"><MethodList values={api.methods}/><code className="text-sm font-semibold text-foreground">{api.path}</code></div><h2 className="mt-5 text-2xl font-semibold">{api.name}</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">{api.description || '该 API 暂未添加说明。'}</p></div><span className="inline-flex items-center gap-2 rounded-xl bg-warning-soft px-3 py-2 text-xs font-medium text-warning"><Coins size={14}/>{api.usageUnits === 0 ? '免费调用' : `每次请求计费 ${api.usageUnits} 次`}</span></div><div className="mt-6 rounded-xl bg-muted/60 px-4 py-3"><p className="text-2xs text-muted-foreground">网关调用地址</p><code className="mt-1 block break-all text-xs text-foreground">{api.methods.join(' / ')} {api.path}</code></div></article><ParameterDetails parameters={api.parameters} accept={api.accept} requestBodyExample={api.requestBodyExample}/></div><TestConsole key={`${service.code}:${api.code}`} api={api}/></div></section>
}

function ParameterDetails({ parameters, accept, requestBodyExample }: { parameters: ServiceParameter[]; accept: string; requestBodyExample: string }) { return <article className="soft-card p-6"><div className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-xl bg-tone-soft text-tone"><Braces size={16}/></span><div><h3 className="font-semibold">参数详情</h3><p className="mt-0.5 text-xs text-muted-foreground">下列字段由网关校验。Body 字段仅适用于非 GET 请求。</p></div></div>{parameters.length === 0 ? <p className="mt-5 rounded-xl bg-muted/60 px-4 py-6 text-center text-xs text-muted-foreground">此 API 无需参数</p> : <div className="mt-5"><table className="stack-table -mx-5 w-[calc(100%+2.5rem)] md:mx-0 md:w-full text-left"><thead><tr className="border-b border-border text-2xs text-muted-foreground"><th className="pb-3">参数</th><th className="pb-3">位置</th><th className="pb-3">类型</th><th className="pb-3">要求</th><th className="pb-3">说明</th></tr></thead><tbody>{parameters.map((item) => <tr key={`${item.location}:${item.name}`} className="border-b border-border text-sm last:border-0"><td className="md:py-3 md:pr-4 font-mono font-medium text-foreground">{item.name}</td><td data-label="位置" className="md:py-3 md:pr-4 text-muted-foreground">{locationLabel(item.location)}</td><td data-label="类型" className="md:py-3 md:pr-4 font-mono text-muted-foreground">{item.dataType}</td><td data-label="要求" className="md:py-3 md:pr-4">{item.required ? <span className="text-danger">必填</span> : <span className="text-muted-foreground">可选</span>}</td><td data-label="说明" className="md:py-3 md:pr-4 text-muted-foreground">{item.description || '—'}</td></tr>)}</tbody></table></div>}{accept && <p className="mt-4 text-xs text-muted-foreground">Accept <code className="ml-2 text-foreground">{accept}</code></p>}{requestBodyExample && <div className="mt-5"><h4 className="mb-2 text-xs font-medium text-foreground/80">Request Body 示例</h4><pre className="overflow-x-auto rounded-xl bg-muted/60 p-4 text-xs text-foreground"><code>{requestBodyExample}</code></pre></div>}</article> }

function TestConsole({ api }: { api: CatalogApi }) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [method, setMethod] = useState(api.methods[0] || 'GET')
  const [bodyDraft, setBodyDraft] = useState(api.requestBodyExample)
  const activeParameters = api.parameters.filter((parameter) => method !== 'GET' || parameter.location !== 'body')
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<TestResult | null>(null)
  const [defaultApiKey, setDefaultApiKey] = useState('')
  const run = async () => {
    setError(''); setResult(null)
    const missing = activeParameters.find((item) => item.required && !values[parameterKey(item)]?.trim())
    if (missing) return setError(`请填写必填参数：${missing.name}`)
    const target = new URL(api.path, window.location.origin)
    const headers = new Headers({ accept: api.accept || 'application/json' })
    const body: Record<string, unknown> = {}
    try {
      for (const parameter of activeParameters) {
        const raw = values[parameterKey(parameter)]?.trim()
        if (!raw) continue
        const value = parseValue(raw, parameter.dataType)
        if (parameter.location === 'header') headers.set(parameter.name, String(value))
        else if (parameter.location === 'body') body[parameter.name] = value
        else target.searchParams.set(parameter.name, String(value))
      }
    } catch (reason) { return setError(reason instanceof Error ? reason.message : '参数格式无效') }
    let requestBody: string | undefined
    if (method !== 'GET' && Object.keys(body).length > 0) requestBody = JSON.stringify(body)
    else if (method !== 'GET' && !api.parameters.some((item) => item.location === 'body') && bodyDraft.trim()) {
      try { JSON.parse(bodyDraft); requestBody = bodyDraft } catch { return setError('Request Body 必须是有效 JSON') }
    }
    if (requestBody) headers.set('content-type', 'application/json')
    setRunning(true)
    const startedAt = performance.now()
    try {
      const fetchToken = async () => (await requestJson<{ token: string }>('/api/account/api-keys/default', { cache: 'no-store' })).token
      const send = (token: string) => { headers.set('authorization', `Bearer ${token}`); return fetch(target, { method, headers, body: requestBody }) }
      const token = defaultApiKey || await fetchToken()
      if (!defaultApiKey) setDefaultApiKey(token)
      let response = await send(token)
      // The cached key may have been replaced or revoked since. Retry only when the key
      // really changed: otherwise the 401 came from the upstream and is the result to show.
      if (response.status === 401 && defaultApiKey) {
        const freshToken = await fetchToken().catch(() => token)
        if (freshToken !== token) { setDefaultApiKey(freshToken); response = await send(freshToken) }
      }
      const text = await response.text()
      setResult({ status: response.status, statusText: response.statusText, durationMs: Math.round(performance.now() - startedAt), usageUnits: response.headers.get('x-accesshub-usage-units'), contentType: response.headers.get('content-type') || 'text/plain', body: formatResponse(text, response.headers.get('content-type')) })
      requestWorkspaceRefresh()
    } catch (reason) { setError(reason instanceof Error ? reason.message : '测试请求失败') }
    finally { setRunning(false) }
  }
  return <aside className="dark deep-card p-6 text-white xl:sticky xl:top-28 xl:self-start"><div className="flex items-start justify-between"><span className="grid size-10 place-items-center rounded-xl bg-foreground/10"><FlaskConical size={18}/></span><span className="rounded-lg bg-warning-soft px-2.5 py-1.5 text-2xs text-warning">{api.usageUnits === 0 ? '免费测试' : '成功后计费'}</span></div><h3 className="mt-5 text-lg font-semibold">测试调用</h3><p className="mt-1 text-xs leading-5 text-muted-foreground">{api.usageUnits === 0 ? '使用默认 API Key 请求真实上游，不会检查或消耗计划配额。' : `使用默认 API Key 请求真实上游；${api.chargeOn === '2xx' ? '返回成功状态（200–299）' : '仅 HTTP 200 '}时消耗 ${api.usageUnits} 次配额，错误响应不计费。`}</p><div className="mt-5 space-y-3"><label className="block text-xs text-muted-foreground">请求方式<select aria-label="测试请求方式" className="access-input mt-2" value={method} onChange={(event) => { setMethod(event.target.value); setResult(null); setError('') }}>{api.methods.map((option) => <option key={option} value={option}>{option}</option>)}</select></label>{activeParameters.length === 0 ? <p className="rounded-xl bg-foreground/10 px-4 py-4 text-xs text-muted-foreground">此 API 无需输入参数</p> : activeParameters.map((parameter) => <label key={parameterKey(parameter)} className="block"><span className="mb-1.5 flex items-center justify-between text-2xs text-muted-foreground"><span>{parameter.name}{parameter.required && <span className="ml-1 text-danger">*</span>}</span><span className="font-mono text-2xs text-muted-foreground">{parameter.location} · {parameter.dataType}</span></span>{parameter.dataType === 'json' ? <textarea rows={4} value={values[parameterKey(parameter)] || ''} onChange={(event) => setValues({ ...values, [parameterKey(parameter)]: event.target.value })} className="access-input resize-y font-mono" placeholder={parameter.description || '{ "key": "value" }'}/> : <input value={values[parameterKey(parameter)] || ''} onChange={(event) => setValues({ ...values, [parameterKey(parameter)]: event.target.value })} className="access-input" placeholder={parameter.dataType === 'boolean' ? 'true 或 false' : parameter.description}/>}</label>)}{method !== 'GET' && !api.parameters.some((item) => item.location === 'body') && <label className="block text-xs text-muted-foreground">Request Body（JSON，可选）<textarea rows={5} value={bodyDraft} onChange={(event) => setBodyDraft(event.target.value)} className="access-input mt-2 resize-y" placeholder='{ "message": "hello" }'/></label>}</div>{error && <p className="mt-4 rounded-xl bg-danger-soft px-3 py-2.5 text-xs text-danger">{error}</p>}<button onClick={() => void run()} disabled={running} className="btn btn-primary mt-5 min-h-11 w-full whitespace-normal"><FlaskConical size={15}/>{running ? '请求中…' : api.usageUnits === 0 ? '使用默认 Key 免费测试' : `使用默认 Key 测试 · 成功扣 ${api.usageUnits} 次`}</button>{result && <div className="mt-5 overflow-hidden rounded-xl bg-background/50"><div className="flex flex-wrap items-center gap-3 border-b border-border px-3 py-2 text-2xs"><span className={result.status >= 200 && result.status < 300 ? 'text-success' : 'text-danger'}>{result.status} {result.statusText}</span><span className="flex items-center gap-1 text-muted-foreground"><Clock3 size={10}/>{result.durationMs}ms</span>{result.usageUnits !== null && <span className="flex items-center gap-1 text-warning"><Gauge size={10}/>{result.usageUnits === '0' ? result.status >= 200 && result.status < 300 && api.usageUnits === 0 ? '免费' : '未计费' : `${result.usageUnits} 次`}</span>}</div><pre className="max-h-80 overflow-auto p-3 text-2xs leading-5 text-muted-foreground"><code>{result.body}</code></pre></div>}</aside>
}

function parseValue(raw: string, type: ServiceParameter['dataType']) { if (type === 'number') { const value = Number(raw); if (!Number.isFinite(value)) throw new Error('数字参数格式无效'); return value } if (type === 'boolean') { if (!['true', 'false'].includes(raw)) throw new Error('布尔参数只能填写 true 或 false'); return raw === 'true' } if (type === 'json') { try { return JSON.parse(raw) } catch { throw new Error('JSON 参数格式无效') } } return raw }
function formatResponse(value: string, contentType: string | null) { let formatted = value; if (contentType?.includes('json')) { try { formatted = JSON.stringify(JSON.parse(value), null, 2) } catch {} } return formatted.length > 20000 ? `${formatted.slice(0, 20000)}\n…响应已截断` : formatted }
function parameterKey(parameter: ServiceParameter) { return `${parameter.location}:${parameter.name}` }
function locationLabel(value: ServiceParameter['location']) { return ({ query: 'Query', header: 'Header', path: 'Path', body: 'JSON Body' })[value] }
function MethodList({ values }: { values: string[] }) { return <span className="flex flex-wrap gap-1">{values.map((value) => <Method key={value} value={value}/>)}</span> }
function Method({ value }: { value: string }) { return <span className={`w-fit rounded-md px-2 py-1 font-mono text-2xs font-semibold ${value === 'GET' ? 'bg-success-soft text-success' : 'bg-primary-soft text-primary-soft-foreground'}`}>{value}</span> }
function Metric({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) { return <div className="soft-card p-5"><span className="grid size-9 place-items-center rounded-xl bg-tone-soft text-tone">{icon}</span><p className="mt-4 text-xl font-semibold">{value}</p><p className="mt-1 text-2xs text-muted-foreground">{label}</p></div> }
function Message({ title, detail, action }: { title: string; detail: string; action: React.ReactNode }) { return <div className="mx-auto max-w-2xl soft-card p-10 text-center"><h2 className="font-semibold">{title}</h2><p className="mt-2 text-sm text-muted-foreground">{detail}</p><div className="mt-5">{action}</div></div> }
function CatalogSkeleton() { return <div className="grid grid-cols-1 animate-pulse gap-5 lg:grid-cols-2"><div className="h-56 soft-card"/><div className="h-56 soft-card"/><div className="h-44 soft-card"/><div className="h-44 soft-card"/></div> }
