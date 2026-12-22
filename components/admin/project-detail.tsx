'use client'

import { useState } from 'react'
import type { ReactNode } from 'react'
import { KeyRound, RefreshCw, ShieldCheck, X } from 'lucide-react'
import type { Project, ProjectEvent } from '@/components/access-hub/types'
import { Empty, Field, LoadError, Notice } from '@/components/access-hub/ui'
import type { NoticeValue } from '@/components/access-hub/ui'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import type { Catalog } from './catalog'
import { formatDuration, formatTime } from './format'
import { messageOf, reauthenticateFor, sendJson, useApi, useCardForm } from './hooks'
import { Card, CopyText, DangerCard, DangerRow, DetailColumns, DetailFallback, Facts, FormCard, PageHeader, RelatedList, Tabs } from './page'
import { projectHref } from './projects'
import { Badge, enabledStatus, purchaseDeliveries, StatusBadge } from './status'
import { DataTable, NameCell, TableSkeleton } from './table'

export type ProjectTab = 'overview' | 'events' | 'settings'
type Credentials = { token: string; signingSecret: string }
const parent = { label: '项目', href: '/admin/projects' }

export function ProjectDetail({ id, tab }: { id: string; tab: ProjectTab }) {
  const state = useApi<{ projects: Project[] }>('/api/admin/projects')
  const project = state.data?.projects.find((item) => item.id === id)
  if (!state.data || !project) return <DetailFallback state={state} name="项目" parent={parent}/>
  const base = projectHref(project)
  const tabs: Array<[ProjectTab, string, string]> = [['overview', '概览', base], ['events', '购买通知', `${base}/events`], ['settings', '设置', `${base}/settings`]]
  return <>
    <PageHeader title={project.name} parent={parent} status={<StatusBadge of={enabledStatus} value={String(project.enabled)}/>} description={<code>{project.code}</code>}/>
    <Tabs label={project.name} items={tabs.map(([key, label, href]) => ({ label, href, current: key === tab }))}/>
    {tab === 'overview' && <ProjectOverview project={project}/>}
    {tab === 'events' && <ProjectEvents project={project}/>}
    {tab === 'settings' && <ProjectSettings key={id} project={project} onSaved={state.reload}/>}
  </>
}

/** Why AccessHub cannot notify this project now, or an empty string when it can. */
function pushBlocker(project: Project) {
  if (!project.enabled) return '项目已停用，启用后才能通知或拉取。'
  if (!project.webhookUrl) return '项目没有通知地址，由项目自行拉取。'
  if (!project.tokenPrefix) return '项目还没有凭据，生成后才能通知。'
  return ''
}

function ProjectOverview({ project }: { project: Project }) {
  const { data, error, reload } = useApi<Catalog>('/api/admin/services')
  const products = useApi<Catalog>('/api/admin/skus')
  if (error && !data) return <LoadError message={error} onRetry={() => void reload()}/>
  const settings = `${projectHref(project)}/settings`
  const todo = [!project.tokenPrefix && { key: 'key', label: '生成凭据', detail: '项目需要凭据才能接收购买结果。', href: settings }, !project.webhookUrl && { key: 'url', label: '填写通知地址（可选）', detail: '填写后会主动通知，不填则由项目定时拉取。', href: settings }].filter((item) => item !== false)
  return <DetailColumns aside={<Card title="概要"><Facts items={[['接收方式', project.webhookUrl ? '主动通知' : '自行拉取'], ['凭据', project.tokenPrefix ? <code key="token">{project.tokenPrefix}</code> : '还没有生成'], ['创建时间', formatTime(project.createdAt)], ['更新时间', formatTime(project.updatedAt)]]}/></Card>}>
    {todo.length > 0 && <Card title="接入还差这些"><RelatedList empty="" items={todo}/></Card>}
    <Card title="由它开通的商品"><RelatedList empty={products.data ? '还没有由它开通的商品。新建商品时选择“项目商品”。' : '正在读取…'} items={(products.data?.skus ?? []).filter((sku) => sku.projectId === project.id).map((sku) => ({ key: sku.id, label: sku.name, detail: `${sku.externalProduct}，${formatDuration(sku.durationValue, sku.durationUnit)}`, href: `/admin/skus/${encodeURIComponent(sku.id)}`, aside: <Badge tone={sku.active ? 'success' : 'neutral'}>{sku.active ? '在售' : '停售'}</Badge> }))}/></Card>
    <Card title="专属计划" description="只在调用这个项目的服务时使用。"><RelatedList empty={data ? '没有专属计划，使用共享计划。' : '正在读取…'} items={(data?.plans ?? []).filter((plan) => plan.projectId === project.id).map((plan) => ({ key: plan.id, label: plan.name, detail: plan.description, href: `/admin/plans/${encodeURIComponent(plan.id)}` }))}/></Card>
    <Card title="服务"><RelatedList empty={data ? '没有属于它的服务。' : '正在读取…'} items={(data?.services ?? []).filter((service) => service.projectId === project.id).map((service) => ({ key: service.id, label: service.name, detail: `${service.apis.length} 个 API`, href: `/admin/services/${encodeURIComponent(service.id)}`, aside: <StatusBadge of={enabledStatus} value={String(service.enabled)}/> }))}/></Card>
  </DetailColumns>
}

function ProjectSettings({ project, onSaved }: { project: Project; onSaved: () => Promise<void> }) {
  const url = `/api/admin/projects/${encodeURIComponent(project.id)}`
  const saved = { name: project.name, code: project.code, webhookUrl: project.webhookUrl ?? '' }
  const save = async (patch: Partial<typeof saved & { enabled: boolean }>) => { await sendJson(url, 'PATCH', { ...saved, enabled: project.enabled, ...patch }); await onSaved() }
  const form = useCardForm(saved, save)
  const [credentials, setCredentials] = useState<Credentials | null>(null)
  const [issuing, setIssuing] = useState(false)
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const issue = async () => {
    try {
      const { token, signingSecret } = await sendJson<Credentials>(`${url}/credentials`, 'POST')
      setCredentials({ token, signingSecret }); window.scrollTo({ top: 0 }); await onSaved()
    } catch (error) { if (!reauthenticateFor(error)) throw error }
  }
  const issueFirst = async () => {
    setIssuing(true); setNotice(null)
    try { await issue() } catch (error) { setNotice({ tone: 'error', text: messageOf(error, '没有生成凭据') }) }
    finally { setIssuing(false) }
  }
  return <div className="space-y-6">
    <div className="max-w-3xl space-y-3">
      <Credential project={project} credentials={credentials} onClose={() => setCredentials(null)}>{!project.tokenPrefix && <button type="button" disabled={issuing} onClick={() => void issueFirst()} className="btn btn-primary"><KeyRound size={15} aria-hidden/>{issuing ? '正在生成…' : '生成凭据'}</button>}</Credential>
      {notice && <Notice value={notice}/>}
    </div>
    <FormCard title="基本信息" form={form}>
      <Field label="名称" hint="用户兑换成功后会看到这个名称"><input required maxLength={80} className="access-input" value={form.value.name} onChange={(event) => form.edit({ name: event.target.value })}/></Field>
      <Field label="编码" hint="随每个通知发给项目。修改后项目需要同步调整。"><input required className="access-input font-mono" value={form.value.code} onChange={(event) => form.edit({ code: event.target.value.toLowerCase() })}/></Field>
      <Field label="通知地址（可选）" hint="必须是公网 HTTPS 地址，不能带查询参数。留空时由项目自行拉取。"><input className="access-input font-mono" inputMode="url" value={form.value.webhookUrl} onChange={(event) => form.edit({ webhookUrl: event.target.value })} placeholder="https://app.example.com/webhooks/accesshub"/></Field>
    </FormCard>
    <DangerCard>
      {project.tokenPrefix && <DangerRow title="更换凭据" detail="旧的 Token 和签名密钥会立即失效，项目换上新凭据前收不到购买结果。"><ConfirmDialog title={`更换“${project.name}”的凭据`} description="旧的 Token 和签名密钥会同时立即失效，不能恢复。项目换上新凭据前，拉取会被拒绝，通知也无法通过验证。" confirmLabel="更换凭据" pendingLabel="正在更换…" onConfirm={issue} trigger={<button type="button" className="btn btn-danger-quiet"><RefreshCw size={15} aria-hidden/>更换凭据</button>}/></DangerRow>}
      {project.enabled
        ? <DangerRow title="停用项目" detail="停用后不再通知，项目也不能拉取，它的兑换码暂时不能兑换。"><ConfirmDialog title={`停用“${project.name}”`} description="项目会停止接收购买结果，用户暂时不能兑换它的商品。没有送达的通知会保留，重新启用后继续发送。" confirmLabel="停用项目" pendingLabel="正在停用…" onConfirm={() => save({ enabled: false })} trigger={<button type="button" className="btn btn-danger-quiet">停用项目</button>}/></DangerRow>
        : <DangerRow title="启用项目" detail="启用后继续发送没有送达的通知，用户也可以兑换它的商品。"><ConfirmDialog tone="primary" title={`启用“${project.name}”`} description="启用后会继续发送没有送达的通知，用户也可以兑换它的商品。" confirmLabel="启用项目" pendingLabel="正在启用…" onConfirm={() => save({ enabled: true })} trigger={<button type="button" className="btn btn-secondary">启用项目</button>}/></DangerRow>}
    </DangerCard>
  </div>
}

/** 凭据只在生成时完整显示一次，所以离开这张卡片前一直保留。 */
function Credential({ project, credentials, onClose, children }: { project: Project; credentials: Credentials | null; onClose: () => void; children?: ReactNode }) {
  return <Card title="凭据" description="Token 用来拉取购买结果，签名密钥用来确认通知来自 AccessHub。生成时需要近期完成过身份验证。" action={children}>
    {credentials ? <div role="status" className="rounded-xl border border-success/30 bg-success-soft p-4">
      <div className="flex items-start justify-between gap-3"><div><p className="flex items-center gap-2 text-sm font-semibold text-success"><ShieldCheck size={16} aria-hidden/>请立即保存这两项内容</p><p className="mt-1 text-xs text-success">完整内容只显示这一次，关闭后只能重新更换。</p></div><button type="button" onClick={onClose} aria-label="关闭凭据" className="btn btn-ghost btn-icon -mr-2 -mt-2 shrink-0"><X size={16} aria-hidden/></button></div>
      <dl className="mt-3 space-y-3 text-sm">{([['API Token', credentials.token], ['签名密钥', credentials.signingSecret]] as const).map(([label, value]) => <div key={label} className="rounded-xl bg-card px-3 py-2"><dt className="text-2xs text-muted-foreground">{label}</dt><dd translate="no"><CopyText value={value} label={label}/></dd></div>)}</dl>
    </div> : <p className="text-sm">{project.tokenPrefix ? <>当前 Token 以 <code>{project.tokenPrefix}</code> 开头。</> : '还没有凭据，项目暂时不能接收购买结果。'}</p>}
  </Card>
}

function ProjectEvents({ project }: { project: Project }) {
  const url = `/api/admin/projects/${encodeURIComponent(project.id)}/events`
  const { data, error, loading, reload } = useApi<{ events: ProjectEvent[] }>(url)
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const blocker = pushBlocker(project)
  if (!data) return error ? <LoadError message={error} onRetry={() => void reload()}/> : <TableSkeleton/>
  const revoked = new Set(data.events.filter((item) => item.type === 'purchase.revoked').map((item) => item.grantId))
  const act = async (event: ProjectEvent, action: 'retry' | 'revoke') => {
    setBusy(event.id); setNotice(null)
    try {
      const { delivered } = await sendJson<{ delivered: boolean }>(`${url}/${encodeURIComponent(event.id)}`, 'POST', { action })
      setNotice({ tone: delivered || action === 'revoke' ? 'success' : 'error', text: `${action === 'revoke' ? '已撤销这次购买。' : ''}${delivered ? '项目已收到。' : blocker || '项目还没有确认收到，系统会自动重试。'}` })
    } catch (reason) {
      if (reauthenticateFor(reason)) return
      if (action === 'revoke') throw reason
      setNotice({ tone: 'error', text: messageOf(reason, '重新通知失败') })
    } finally { setBusy('') }
    await reload()
  }
  return <>
    <p className="mb-3 text-sm text-muted-foreground">显示最近 100 条。{blocker}</p>
    {notice && <div className="mb-3"><Notice value={notice}/></div>}
    {error && <p role="alert" className="mb-3 rounded-xl bg-danger-soft px-3 py-2.5 text-sm text-danger">{error}</p>}
    {data.events.length ? <DataTable label="购买通知" rows={data.events} busy={loading} columns={[
      { label: '通知', cell: (event) => <NameCell name={<>{event.type === 'purchase.completed' ? '购买完成' : '购买撤销'}{event.type === 'purchase.completed' && revoked.has(event.grantId) && <span className="ml-2"><Badge>已撤销</Badge></span>}</>} detail={`第 ${event.sequence} 条，${formatTime(event.createdAt)}`}/> },
      { label: '商品', cell: (event) => <NameCell name={<code className="text-xs">{event.data.product}</code>} detail={`${event.data.months} 个月`}/> },
      { label: '状态', cell: (event) => <div className="min-w-0"><StatusBadge of={purchaseDeliveries} value={event.deliveryStatus}/>{event.deliveryAttempts > 0 && <p className="mt-1 text-2xs text-muted-foreground">尝试了 {event.deliveryAttempts} 次</p>}{event.lastError && <p className="mt-1 line-clamp-2 max-w-72 text-2xs text-danger">{event.lastError}</p>}</div> },
      { label: '操作', action: true, cell: (event) => <span className="inline-flex flex-wrap justify-end gap-2 max-md:[&>*]:flex-1">
        <button type="button" disabled={Boolean(busy || blocker) || event.deliveryStatus === 'delivering'} title={blocker || undefined} aria-label={`重新通知第 ${event.sequence} 条`} onClick={() => void act(event, 'retry')} className="btn btn-secondary px-3">{busy === event.id ? '正在处理…' : '重新通知'}</button>
        {event.type === 'purchase.completed' && !revoked.has(event.grantId) && <ConfirmDialog title="撤销这次购买" description={<><span className="block break-all font-mono text-xs">{event.data.product}，{event.data.months} 个月</span><span className="mt-2 block">“{project.name}”会收到通知，收回这次购买开通的内容。撤销后不能恢复，也不会退款。需要退款请在支付渠道处理。</span></>} confirmLabel="撤销购买" pendingLabel="正在撤销…" onConfirm={() => act(event, 'revoke')} trigger={<button type="button" disabled={Boolean(busy)} aria-label={`撤销第 ${event.sequence} 条购买`} className="btn btn-danger-quiet px-3">撤销</button>}/>}
      </span> },
    ]}/> : <Empty title="还没有购买通知" detail="用户兑换这个项目的商品后，会显示在这里。"/>}
  </>
}
