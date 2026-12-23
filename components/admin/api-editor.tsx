'use client'

import { useState } from 'react'
import type { FormEvent } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { ApiService, ServiceApi, ServiceParameter } from '@/components/access-hub/types'
import { EditorActions, Field, Notice, Toggle } from '@/components/access-hub/ui'
import type { NoticeValue } from '@/components/access-hub/ui'
import type { Catalog } from './catalog'
import { messageOf, sendJson, useApi, useOpen, useUnsavedWarning } from './hooks'
import { Card, CopyText, DetailFallback, PageHeader } from './page'
import { serviceHref } from './services'
import { enabledStatus, StatusBadge } from './status'

type ApiForm = { code: string; name: string; description: string; path: string; accept: string; requestBodyExample: string; methods: ServiceApi['methods']; usageUnits: string; chargeOn: ServiceApi['chargeOn']; timeoutMs: string; enabled: boolean; parameters: ServiceParameter[] }
const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
const emptyApi: ApiForm = { code: '', name: '', description: '', path: '/', accept: '', requestBodyExample: '', methods: ['POST'], usageUnits: '1', chargeOn: '2xx', timeoutMs: '30000', enabled: true, parameters: [] }
const formFor = (api: ServiceApi): ApiForm => ({ code: api.code, name: api.name, description: api.description, path: api.path, accept: api.accept, requestBodyExample: api.requestBodyExample, methods: api.methods, usageUnits: String(api.usageUnits), chargeOn: api.chargeOn, timeoutMs: String(api.timeoutMs), enabled: api.enabled, parameters: api.parameters })

/** 新增或修改一个 API。没有给出 apiId 时是新增。 */
export function ApiEditor({ serviceId, apiId }: { serviceId: string; apiId?: string }) {
  const state = useApi<Catalog>('/api/admin/services')
  const service = state.data?.services.find((item) => item.id === serviceId)
  if (!state.data || !service) return <DetailFallback state={state} name="服务" parent={{ label: '服务', href: '/admin/services' }}/>
  const api = service.apis.find((item) => item.id === apiId)
  if (apiId && !api) return <DetailFallback state={state} name=" API" parent={{ label: service.name, href: serviceHref(service) }}/>
  return <Editor key={apiId ?? 'new'} service={service} api={api} reload={state.reload}/>
}

function Editor({ service, api, reload }: { service: ApiService; api?: ServiceApi; reload: () => Promise<void> }) {
  const open = useOpen()
  const saved = api ? formFor(api) : emptyApi
  const [edits, setEdits] = useState<Partial<ApiForm>>({})
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const form = { ...saved, ...edits }
  const dirty = JSON.stringify(form) !== JSON.stringify(saved)
  const edit = (patch: Partial<ApiForm>) => { setNotice(null); setEdits((current) => ({ ...current, ...patch })) }
  const setParameters = (parameters: ServiceParameter[]) => edit({ parameters })
  const editParameter = (index: number, patch: Partial<ServiceParameter>) => setParameters(form.parameters.map((item, position) => position === index ? { ...item, ...patch } : item))
  useUnsavedWarning(dirty && !saving)

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!form.methods.length) return setNotice({ tone: 'error', text: '请至少选择一种请求方式' })
    setSaving(true); setNotice(null)
    try {
      const url = `/api/admin/services/${encodeURIComponent(service.id)}/apis`
      const { api: result } = await sendJson<{ api: ServiceApi }>(api ? `${url}/${encodeURIComponent(api.id)}` : url, api ? 'PATCH' : 'POST', form)
      if (!api) return open(`${serviceHref(service)}/apis/${encodeURIComponent(result.id)}`)
      await reload(); setEdits({}); setNotice({ tone: 'success', text: '已保存' })
    } catch (error) { setNotice({ tone: 'error', text: messageOf(error, '没有保存成功') }) }
    setSaving(false)
  }

  const address = `/api/gateway/${service.code}/${form.code || '编码'}`
  return <>
    <PageHeader title={api ? api.name : '新增 API'} parent={{ label: service.name, href: serviceHref(service) }} status={api && <StatusBadge of={enabledStatus} value={String(api.enabled)}/>} description={api && <CopyText value={address} label="调用地址"/>}/>
    <form onSubmit={(event) => void save(event)} className="max-w-3xl"><fieldset disabled={saving} className="min-w-0 space-y-6">
      <Card title="基本信息"><div className="space-y-5">
        <Field label="名称"><input required className="access-input" value={form.name} onChange={(event) => edit({ name: event.target.value })} placeholder="对话生成"/></Field>
        <Field label="编码" hint={`用户的调用地址是 ${address}${api ? '。修改后原来的地址会失效。' : ''}`}><input required className="access-input font-mono" value={form.code} onChange={(event) => edit({ code: event.target.value.toLowerCase() })} placeholder="chat"/></Field>
        <Field label="说明（可选）"><textarea rows={2} className="access-input resize-none" value={form.description} onChange={(event) => edit({ description: event.target.value })}/></Field>
        <Toggle checked={form.enabled} onChange={(enabled) => edit({ enabled })} title="启用" detail="停用后，用户不能调用这个 API。"/>
      </div></Card>
      <Card title="请求"><div className="space-y-5">
        <fieldset><legend className="mb-2 text-sm font-medium">请求方式</legend><div className="flex flex-wrap gap-2">{methods.map((method) => <label key={method} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-border px-3 font-mono text-sm has-checked:border-primary has-checked:bg-primary-soft/60 pointer-coarse:min-h-11"><input type="checkbox" className="size-4 accent-primary" checked={form.methods.includes(method)} onChange={(event) => edit({ methods: event.target.checked ? methods.filter((item) => item === method || form.methods.includes(item)) : form.methods.filter((item) => item !== method) })}/>{method}</label>)}</div></fieldset>
        <Field label="上游路径" hint="接在服务地址后面，路径参数写成 {id}"><input required className="access-input font-mono" value={form.path} onChange={(event) => edit({ path: event.target.value })} placeholder="/chat/completions"/></Field>
      </div></Card>
      <Card title="参数" description="填写后，网关会按这里检查用户传来的参数。没有参数可以不填。">
        <div className="space-y-3">
          {form.parameters.map((parameter, index) => <div key={index} role="group" aria-label={`参数 ${parameter.name || index + 1}`} className="grid grid-cols-2 gap-2 rounded-xl border border-border p-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto_auto]">
            <input required aria-label={`参数 ${index + 1} 名称`} className="access-input font-mono max-sm:col-span-2" value={parameter.name} onChange={(event) => editParameter(index, { name: event.target.value })} placeholder="参数名"/>
            <select aria-label={`参数 ${index + 1} 位置`} className="access-input" value={parameter.location} onChange={(event) => { const location = event.target.value as ServiceParameter['location']; editParameter(index, { location, required: location === 'path' || parameter.required }) }}><option value="body">请求正文</option><option value="query">地址参数</option><option value="path">路径</option><option value="header">请求头</option></select>
            <select aria-label={`参数 ${index + 1} 类型`} className="access-input" value={parameter.dataType} onChange={(event) => editParameter(index, { dataType: event.target.value as ServiceParameter['dataType'] })}><option value="string">文本</option><option value="number">数字</option><option value="boolean">是或否</option><option value="json">JSON</option></select>
            <label className="flex min-h-10 items-center gap-2 px-1 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={parameter.required} onChange={(event) => editParameter(index, { required: event.target.checked })}/>必填</label>
            <button type="button" aria-label={`删除参数 ${parameter.name || index + 1}`} onClick={() => setParameters(form.parameters.filter((_, position) => position !== index))} className="btn btn-ghost btn-icon justify-self-end hover:text-danger"><Trash2 size={16} aria-hidden/></button>
            <input aria-label={`参数 ${index + 1} 说明`} className="access-input col-span-full" value={parameter.description} onChange={(event) => editParameter(index, { description: event.target.value })} placeholder="说明（可选）"/>
          </div>)}
          <button type="button" onClick={() => setParameters([...form.parameters, { name: '', location: form.methods.some((method) => method !== 'GET') ? 'body' : 'query', dataType: 'string', required: false, description: '' }])} className="btn btn-secondary"><Plus size={15} aria-hidden/>添加参数</button>
        </div>
      </Card>
      <Card title="计费"><div className="space-y-5"><Field label="每次调用计费次数" hint="填 0 表示免费。超时和出错不扣。"><input type="number" min="0" max="10000" required className="access-input tabular-nums" value={form.usageUnits} onChange={(event) => edit({ usageUnits: event.target.value })}/></Field>
        <Field label="上游返回什么时扣除" hint={`${api ? '' : '新增的 API 默认为所有成功状态。'}202 表示上游已接受、稍后处理，扣除后即使处理失败也不会退回。`}><select className="access-input" value={form.chargeOn} onChange={(event) => edit({ chargeOn: event.target.value as ServiceApi['chargeOn'] })}><option value="2xx">所有成功状态（200–299）</option><option value="200">只有 200</option></select></Field>
      </div></Card>
      <details className="soft-card group"><summary className="px-5 py-4 text-base font-semibold">高级设置<span className="ml-2 text-xs font-normal text-muted-foreground">超时、Accept 和请求示例</span></summary><div className="space-y-5 px-5 pb-5">
        <Field label="等待上游的最长时间（毫秒）"><input type="number" min="1000" max="120000" step="1000" required className="access-input tabular-nums" value={form.timeoutMs} onChange={(event) => edit({ timeoutMs: event.target.value })} onInvalid={(event) => { event.currentTarget.closest('details')!.open = true }}/></Field>
        <Field label="Accept 请求头（可选）" hint="留空时使用调用方传来的值"><input className="access-input font-mono" maxLength={255} value={form.accept} onChange={(event) => edit({ accept: event.target.value })} placeholder="application/json"/></Field>
        <Field label="请求正文示例（可选）" hint="JSON，显示在服务中心的 API 页面，也是测试调用的初始内容"><textarea rows={8} maxLength={20000} className="access-input resize-y font-mono" value={form.requestBodyExample} onChange={(event) => edit({ requestBodyExample: event.target.value })} placeholder={'{ "message": "hello" }'}/></Field>
      </div></details>
      {notice && <Notice value={notice}/>}
    </fieldset><EditorActions dirty={dirty} saving={saving} onReset={() => { setEdits({}); setNotice(null) }} label={api ? '保存 API' : '新增 API'}/></form>
  </>
}
