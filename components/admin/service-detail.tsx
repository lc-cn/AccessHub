'use client'

import Link from 'next/link'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { FileJson, Plus } from 'lucide-react'
import { MarkdownIntroduction } from '@/components/access-hub/markdown-introduction'
import { OpenApiImport } from '@/components/access-hub/openapi-import'
import type { ApiService, ServiceApi } from '@/components/access-hub/types'
import { Field, Notice } from '@/components/access-hub/ui'
import type { NoticeValue } from '@/components/access-hub/ui'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import type { Catalog } from './catalog'
import { messageOf, pageOf, sendJson, useApi, useCardForm, useListState, useOpen, useUnsavedWarning } from './hooks'
import { Card, DangerCard, DangerRow, DetailFallback, DetailSkeleton, FormCard, PageHeader, Tabs } from './page'
import { serviceHref } from './services'
import { Badge, enabledStatus, StatusBadge } from './status'
import { Day, ListView, NameCell, Toolbar } from './table'
import type { Column } from './table'

export type ServiceTab = 'apis' | 'settings'
type ServiceForm = { code: string; name: string; projectId: string; description: string; introduce: string; transport: ApiService['transport']; bindingName: string; baseUrl: string; authType: ApiService['authType']; authToken: string; authHeader: string; authQuery: string; authValue: string; authUsername: string; authPassword: string; requiredPermissionId: string; enabled: boolean }
const parent = { label: '服务', href: '/admin/services' }
const emptyService: ServiceForm = { code: '', name: '', projectId: '', description: '', introduce: '', transport: 'http', bindingName: '', baseUrl: '', authType: 'none', authToken: '', authHeader: 'x-api-key', authQuery: 'api_key', authValue: '', authUsername: '', authPassword: '', requiredPermissionId: '', enabled: true }
const formFor = (service: ApiService): ServiceForm => ({ ...emptyService, code: service.code, name: service.name, projectId: service.projectId ?? '', description: service.description, introduce: service.introduce, transport: service.transport, bindingName: service.bindingName ?? '', baseUrl: service.baseUrl, authType: service.authType, authHeader: service.authHeader || emptyService.authHeader, authQuery: service.authQuery || emptyService.authQuery, authUsername: service.authUsername ?? '', requiredPermissionId: service.requiredPermissionId ?? '', enabled: service.enabled })

export function ServiceDetail({ id, tab }: { id: string; tab: ServiceTab }) {
  const state = useApi<Catalog>('/api/admin/services')
  const service = state.data?.services.find((item) => item.id === id)
  if (!state.data || !service) return <DetailFallback state={state} name="服务" parent={parent}/>
  const base = serviceHref(service)
  return <>
    <PageHeader title={service.name} parent={parent} status={<StatusBadge of={enabledStatus} value={String(service.enabled)}/>} description={service.description || <code>{service.code}</code>} action={tab === 'apis' && <><Link href={`${base}/import`} className="btn btn-secondary"><FileJson size={16} aria-hidden/>导入 API</Link><Link href={`${base}/apis/new`} className="btn btn-primary"><Plus size={16} aria-hidden/>新增 API</Link></>}/>
    <Tabs label={service.name} items={[{ href: base, label: 'API', current: tab === 'apis' }, { href: `${base}/settings`, label: '设置', current: tab === 'settings' }]}/>
    {tab === 'apis' ? <Apis service={service} state={state}/> : <ServiceSettings key={id} service={service} catalog={state.data} onSaved={state.reload}/>}
  </>
}

function Apis({ service, state }: { service: ApiService; state: { error: string; loading: boolean; reload: () => Promise<void> } }) {
  const base = serviceHref(service)
  const list = useListState(base)
  const apiHref = (api: ServiceApi) => `${base}/apis/${encodeURIComponent(api.id)}`
  const page = pageOf(service.apis, list, (api) => `${api.name} ${api.code} ${api.path} ${api.methods.join(' ')}`, { name: (api) => api.name, usage: (api) => api.usageUnits, updatedAt: (api) => api.updatedAt })
  const columns: Column<ServiceApi>[] = [
    { label: 'API', sort: 'name', cell: (api) => <NameCell href={apiHref(api)} name={api.name} detail={<code>/api/gateway/{service.code}/{api.code}</code>}/> },
    { label: '请求方式', cell: (api) => <span className="flex flex-wrap gap-1 max-md:justify-end">{api.methods.map((method) => <Badge key={method} tone="info">{method}</Badge>)}</span> },
    { label: '状态', cell: (api) => <StatusBadge of={enabledStatus} value={String(api.enabled)}/> },
    { label: '每次计费', sort: 'usage', numeric: true, cell: (api) => api.usageUnits ? `${api.usageUnits} 次${api.chargeOn === '200' ? '（仅 200）' : ''}` : '免费' },
    { label: '更新时间', sort: 'updatedAt', cell: (api) => <Day value={api.updatedAt}/> },
  ]
  return <>
    {service.apis.length > 0 && <Toolbar list={list} placeholder="搜索 API 名称、编码或路径" total={page.total}/>}
    <ListView label="API" list={list} data={page} error={state.error} loading={state.loading} onRetry={() => void state.reload()} columns={columns} href={apiHref} empty={{ title: '还没有 API', detail: '逐个新增，或者从 OpenAPI 文档批量导入。', action: <Link href={`${base}/apis/new`} className="btn btn-primary">新增 API</Link> }}/>
  </>
}

function ServiceSettings({ service, catalog, onSaved }: { service: ApiService; catalog: Catalog; onSaved: () => Promise<void> }) {
  const saved = formFor(service)
  const save = async (patch: Partial<ServiceForm>) => { await sendJson(`/api/admin/services/${encodeURIComponent(service.id)}`, 'PATCH', { ...saved, ...patch }); await onSaved() }
  const basics = useCardForm({ name: saved.name, code: saved.code, projectId: saved.projectId, description: saved.description }, save)
  const { transport, bindingName, baseUrl, authType, authToken, authHeader, authQuery, authValue, authUsername, authPassword } = saved
  const connection = useCardForm({ transport, bindingName, baseUrl, authType, authToken, authHeader, authQuery, authValue, authUsername, authPassword }, save)
  const access = useCardForm({ requiredPermissionId: saved.requiredPermissionId }, save)
  const introduce = useCardForm({ introduce: saved.introduce }, save)
  return <div className="space-y-6">
    <FormCard title="基本信息" form={basics}><BasicFields form={basics.value} edit={basics.edit} catalog={catalog}/></FormCard>
    <FormCard title="连接" description="密钥加密保存，保存后不再显示。" form={connection}><ConnectionFields form={connection.value} edit={connection.edit} catalog={catalog} service={service}/></FormCard>
    <FormCard title="谁能调用" description="决定服务在服务中心对谁可见，以及谁能调用它的 API。" form={access}><AccessField value={access.value.requiredPermissionId} edit={access.edit} catalog={catalog}/></FormCard>
    <FormCard title="详细介绍" description="显示在服务中心的服务页，支持 Markdown。" form={introduce}><IntroduceField value={introduce.value.introduce} edit={introduce.edit}/></FormCard>
    <DangerCard>{service.enabled
      ? <DangerRow title="停用服务" detail="停用后，这个服务的全部 API 立即停止接受调用。"><ConfirmDialog title={`停用“${service.name}”`} description={`${service.apis.length} 个 API 会立即停止接受调用，正在使用它们的程序会收到错误。可以随时重新启用。`} confirmLabel="停用服务" pendingLabel="正在停用…" onConfirm={() => save({ enabled: false })} trigger={<button type="button" className="btn btn-danger-quiet">停用服务</button>}/></DangerRow>
      : <DangerRow title="启用服务" detail="启用后，处于启用状态的 API 可以被调用。"><ConfirmDialog tone="primary" title={`启用“${service.name}”`} description="启用后，处于启用状态的 API 可以立即被调用。" confirmLabel="启用服务" pendingLabel="正在启用…" onConfirm={() => save({ enabled: true })} trigger={<button type="button" className="btn btn-secondary">启用服务</button>}/></DangerRow>}</DangerCard>
  </div>
}

type FieldsProps<K extends keyof ServiceForm> = { form: Pick<ServiceForm, K>; edit: (patch: Partial<Pick<ServiceForm, K>>) => void; catalog: Catalog }
function BasicFields({ form, edit, catalog }: FieldsProps<'name' | 'code' | 'projectId' | 'description'>) {
  return <>
    <Field label="名称"><input required className="access-input" value={form.name} onChange={(event) => edit({ name: event.target.value })} placeholder="示例服务"/></Field>
    <Field label="编码" hint="是调用地址的一部分。修改后，原来的调用地址会失效。"><input required className="access-input font-mono" value={form.code} onChange={(event) => edit({ code: event.target.value.toLowerCase() })} placeholder="example"/></Field>
    <Field label="所属项目（可选）" hint="选择后，调用时先使用这个项目的计划，再使用共享计划。"><select className="access-input" value={form.projectId} onChange={(event) => edit({ projectId: event.target.value })}><option value="">不属于任何项目</option>{catalog.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></Field>
    <Field label="说明（可选）"><textarea rows={2} className="access-input resize-none" value={form.description} onChange={(event) => edit({ description: event.target.value })} placeholder="一句话说明这个服务能做什么"/></Field>
  </>
}

type Connection = 'transport' | 'bindingName' | 'baseUrl' | 'authType' | 'authToken' | 'authHeader' | 'authQuery' | 'authValue' | 'authUsername' | 'authPassword'
function ConnectionFields({ form, edit, catalog, service }: FieldsProps<Connection> & { service?: ApiService }) {
  const bindings = catalog.workerBindings
  const known = bindings.some((item) => item.binding === form.bindingName)
  const keep = Boolean(service?.authConfigured && service.authType === form.authType)
  const secret = (label: string, name: 'authToken' | 'authValue' | 'authPassword') => <Field label={label} hint={keep ? '留空则继续使用已保存的内容' : undefined}><input type="password" autoComplete="new-password" className="access-input" value={form[name]} onChange={(event) => edit({ [name]: event.target.value })} placeholder={keep ? '已保存' : ''}/></Field>
  const changeTransport = (transport: ApiService['transport']) => edit({ transport, bindingName: transport === 'worker_binding' ? form.bindingName || bindings[0]?.binding || '' : form.bindingName, baseUrl: form.transport === 'worker_binding' && transport === 'http' ? '' : form.baseUrl })
  return <>
    <Field label="连接方式" hint={bindings.length ? undefined : '当前部署没有配置内网服务，只能使用公网地址。'}><select className="access-input" value={form.transport} onChange={(event) => changeTransport(event.target.value as ApiService['transport'])}><option value="http">公网地址</option><option value="worker_binding" disabled={!bindings.length && form.transport !== 'worker_binding'}>内网服务（Cloudflare Worker）</option></select></Field>
    {form.transport === 'http'
      ? <Field label="服务地址" hint="必须是公网 HTTPS 地址"><input required className="access-input font-mono" inputMode="url" value={form.baseUrl} onChange={(event) => edit({ baseUrl: event.target.value })} placeholder="https://api.example.com/v1"/></Field>
      : <Field label="内网服务" hint="列表来自当前部署的配置，调用不经过公网。"><select required className="access-input" value={form.bindingName} onChange={(event) => edit({ bindingName: event.target.value })}><option value="" disabled>选择服务</option>{form.bindingName && !known && <option value={form.bindingName}>{form.bindingName}（当前部署不可用）</option>}{bindings.map((item) => <option key={item.binding} value={item.binding}>{item.label}（{item.service}）</option>)}</select></Field>}
    <Field label="上游鉴权" hint="网关调用上游时自动带上，用户看不到。"><select className="access-input" value={form.authType} onChange={(event) => edit({ authType: event.target.value as ApiService['authType'] })}><option value="none">不需要</option><option value="bearer">Bearer Token</option><option value="header">自定义请求头</option><option value="query">地址参数</option><option value="basic">用户名和密码（Basic）</option></select></Field>
    {form.authType === 'bearer' && secret('Token', 'authToken')}
    {form.authType === 'header' && <><Field label="请求头名称"><input required className="access-input font-mono" value={form.authHeader} onChange={(event) => edit({ authHeader: event.target.value })}/></Field>{secret('请求头的值', 'authValue')}</>}
    {form.authType === 'query' && <><Field label="参数名"><input required className="access-input font-mono" value={form.authQuery} onChange={(event) => edit({ authQuery: event.target.value })}/></Field>{secret('参数值', 'authValue')}</>}
    {form.authType === 'basic' && <><Field label="用户名"><input required className="access-input" value={form.authUsername} onChange={(event) => edit({ authUsername: event.target.value })}/></Field>{secret('密码', 'authPassword')}</>}
  </>
}

function AccessField({ value, edit, catalog }: { value: string; edit: (patch: { requiredPermissionId: string }) => void; catalog: Catalog }) {
  const benefit = catalog.permissions.find((item) => item.id === value)
  return <>
    <Field label="需要的 API 权益" hint={catalog.permissions.length ? undefined : '还没有 API 权益，请先在“订阅计划”里新建。'}><select className="access-input" value={value} onChange={(event) => edit({ requiredPermissionId: event.target.value })}><option value="">不需要，所有用户都能调用</option>{catalog.permissions.map((item) => <option key={item.id} value={item.id}>{item.name}（{item.code}）</option>)}</select></Field>
    {benefit && <p className={`rounded-xl px-3 py-2.5 text-sm ${benefit.planIds.length ? 'bg-muted text-foreground/85' : 'bg-warning-soft text-warning'}`}>{benefit.planIds.length ? `包含它的计划：${benefit.planIds.map((id) => catalog.plans.find((plan) => plan.id === id)?.name).filter(Boolean).join('、')}。` : '还没有计划包含这项权益，用户暂时都不能调用。'}<Link href={`/admin/permissions/${encodeURIComponent(benefit.id)}`} className="ml-1 rounded underline underline-offset-4">查看权益</Link></p>}
  </>
}

function IntroduceField({ value, edit }: { value: string; edit: (patch: { introduce: string }) => void }) {
  return <><Field label="内容（可选）"><textarea rows={10} maxLength={20000} className="access-input resize-y font-mono" value={value} onChange={(event) => edit({ introduce: event.target.value })} placeholder={'## 如何使用\n\n写下接入方式和注意事项'}/></Field>{value.trim() && <details className="rounded-xl border border-border px-4 py-3"><summary className="text-sm font-medium">预览</summary><div className="mt-3"><MarkdownIntroduction value={value}/></div></details>}</>
}

export function NewService() {
  const open = useOpen()
  const { data, error } = useApi<Catalog>('/api/admin/services')
  const [form, setForm] = useState(emptyService)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const edit = (patch: Partial<ServiceForm>) => setForm((current) => ({ ...current, ...patch }))
  useUnsavedWarning(!saving && JSON.stringify(form) !== JSON.stringify(emptyService))
  const create = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setNotice(null)
    try { const { service } = await sendJson<{ service: ApiService }>('/api/admin/services', 'POST', form); open(serviceHref(service)) }
    catch (reason) { setNotice({ tone: 'error', text: messageOf(reason, '没有新增成功') }); setSaving(false) }
  }
  if (!data) return error ? <Notice value={{ tone: 'error', text: error }}/> : <DetailSkeleton/>
  return <>
    <PageHeader title="新增服务" parent={parent} description="先连接上游服务，创建后再新增或导入 API。"/>
    <form onSubmit={(event) => void create(event)} className="max-w-3xl"><fieldset disabled={saving} className="min-w-0 space-y-6">
      <Card title="基本信息"><div className="space-y-5"><BasicFields form={form} edit={edit} catalog={data}/></div></Card>
      <Card title="连接" description="密钥加密保存，保存后不再显示。"><div className="space-y-5"><ConnectionFields form={form} edit={edit} catalog={data}/></div></Card>
      <Card title="谁能调用"><div className="space-y-5"><AccessField value={form.requiredPermissionId} edit={edit} catalog={data}/></div></Card>
      {notice && <Notice value={notice}/>}
      <div className="flex justify-end"><button className="btn btn-primary max-sm:w-full">{saving ? '正在新增…' : '新增服务'}</button></div>
    </fieldset></form>
  </>
}

export function ImportApis({ id }: { id: string }) {
  const state = useApi<Catalog>('/api/admin/services')
  const service = state.data?.services.find((item) => item.id === id)
  if (!state.data || !service) return <DetailFallback state={state} name="服务" parent={parent}/>
  const base = serviceHref(service)
  return <><PageHeader title="导入 API" parent={{ label: service.name, href: base }} description="粘贴或上传 OpenAPI 3.0 / 3.1 的 JSON 文档，预览后选择要导入的 API。"/><OpenApiImport serviceId={id} onImported={() => void state.reload()} done={<Link href={base} className="btn btn-secondary">查看 API 列表</Link>}/></>
}

