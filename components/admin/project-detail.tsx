'use client'

import { useState } from 'react'
import type { ReactNode } from 'react'
import Link from 'next/link'
import { Check, Copy, ExternalLink, KeyRound, RefreshCw, ShieldCheck, X } from 'lucide-react'
import type { Project, ProjectEvent, Sku } from '@/components/access-hub/types'
import { Empty, Field, LoadError, Notice } from '@/components/access-hub/ui'
import type { NoticeValue } from '@/components/access-hub/ui'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { deliveryAdvice, projectSetup } from '@/lib/project-setup'
import type { SetupProgress, SetupStep } from '@/lib/project-setup'
import type { Catalog } from './catalog'
import { formatDuration, formatTime } from './format'
import { messageOf, reauthenticateFor, sendJson, useApi, useCardForm, useCopied, useUnsavedWarning } from './hooks'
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
  const events = useApi<{ events: ProjectEvent[] }>(`/api/admin/projects/${encodeURIComponent(project.id)}/events`)
  if (error && !data) return <LoadError message={error} onRetry={() => void reload()}/>
  // The steps come first on the page, so wait for them instead of pushing the rest down.
  if ((!products.data && !products.error) || (!events.data && !events.error)) return <TableSkeleton/>
  const own = (products.data?.skus ?? []).filter((sku) => sku.projectId === project.id)
  const active = own.filter((sku) => sku.active)
  const setup = products.data && events.data ? projectSetup(project, active.length, events.data.events) : null
  const newProduct = `/admin/skus/new?project=${encodeURIComponent(project.id)}`
  return <DetailColumns aside={<><Card title="概要"><Facts items={[['接收方式', project.webhookUrl ? '主动通知' : '自行拉取'], ['凭据', project.tokenPrefix ? <code key="token">{project.tokenPrefix}</code> : '还没有生成'], ['创建时间', formatTime(project.createdAt)], ['更新时间', formatTime(project.updatedAt)]]}/></Card><ConnectionCard project={project}/></>}>
    {setup && !setup.complete && <SetupCard project={project} setup={setup} products={active} newProduct={newProduct}/>}
    <Card title="由它开通的商品" action={<Link href={newProduct} className="btn btn-secondary">新建商品</Link>}><RelatedList empty={products.data ? '还没有由它开通的商品。' : products.error || '正在读取…'} items={own.map((sku) => ({ key: sku.id, label: sku.name, detail: `${sku.externalProduct}，${formatDuration(sku.durationValue, sku.durationUnit)}`, href: `/admin/skus/${encodeURIComponent(sku.id)}`, aside: <Badge tone={sku.active ? 'success' : 'neutral'}>{sku.active ? '在售' : '停售'}</Badge> }))}/></Card>
    <Card title="专属计划" description="只在调用这个项目的服务时使用。"><RelatedList empty={data ? '没有专属计划，使用共享计划。' : '正在读取…'} items={(data?.plans ?? []).filter((plan) => plan.projectId === project.id).map((plan) => ({ key: plan.id, label: plan.name, detail: plan.description, href: `/admin/plans/${encodeURIComponent(plan.id)}` }))}/></Card>
    <Card title="服务"><RelatedList empty={data ? '没有属于它的服务。' : '正在读取…'} items={(data?.services ?? []).filter((service) => service.projectId === project.id).map((service) => ({ key: service.id, label: service.name, detail: `${service.apis.length} 个 API`, href: `/admin/services/${encodeURIComponent(service.id)}`, aside: <StatusBadge of={enabledStatus} value={String(service.enabled)}/> }))}/></Card>
  </DetailColumns>
}

const stepText: Record<SetupStep, { title: string; detail: string }> = {
  credentials: { title: '生成凭据，填到项目里', detail: '凭据由 AccessHub 生成，包括 API Token 和签名密钥，完整内容只显示一次。' },
  webhook: { title: '填写通知地址', detail: '用户兑换后立即通知项目。不填时由项目定时拉取，开通会慢一些。' },
  product: { title: '新建由它开通的商品', detail: '商品标识必须和项目里的套餐标识完全一致，项目靠它决定开通什么。' },
  redeem: { title: '生成一个兑换码，自己试兑换', detail: '请用你在项目里登录的同一个 ProfileHub 账号兑换。这会真的开通一次，之后可以在“购买通知”里撤销。' },
  delivery: { title: '确认项目收到购买通知', detail: '项目返回成功后，这一步会自动完成。没有收到时，系统每 15 分钟检查一次并重试。' },
  site: { title: '填写服务网址', detail: '用户兑换后可以直接点过去使用。' },
}

function SetupCard({ project, setup, products, newProduct }: { project: Project; setup: SetupProgress; products: Sku[]; newProduct: string }) {
  const base = projectHref(project)
  const actions: Record<SetupStep, { href: string; label: string }> = {
    credentials: { href: `${base}/settings`, label: '去生成凭据' },
    webhook: { href: `${base}/settings`, label: '填写地址' },
    product: { href: newProduct, label: '新建商品' },
    redeem: { href: products.length === 1 ? `/admin/skus/${encodeURIComponent(products[0].id)}/codes` : '/admin/skus?kind=external', label: '去生成兑换码' },
    delivery: { href: `${base}/events`, label: '查看购买通知' },
    site: { href: `${base}/settings`, label: '填写网址' },
  }
  const required = setup.steps.filter((step) => !step.optional)
  return <Card title="完成接入" description={`必做步骤已完成 ${required.filter((step) => step.done).length} / ${required.length}`}>
    <ol className="-my-2 divide-y divide-border">{setup.steps.map((step, index) => {
      const current = step.key === setup.next
      return <li key={step.key} aria-current={current ? 'step' : undefined} className="flex gap-3 py-3.5">
        <span aria-hidden className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-2xs font-semibold tabular-nums ${step.done ? 'bg-success-soft text-success' : current ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>{step.done ? <Check size={14}/> : index + 1}</span>
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0"><p className="flex flex-wrap items-center gap-2 text-sm font-medium">{stepText[step.key].title}{step.done ? <span className="sr-only">（已完成）</span> : step.optional && <Badge>可选</Badge>}</p>{!step.done && <p className="mt-0.5 text-xs text-muted-foreground text-pretty">{stepText[step.key].detail}</p>}{step.key === 'delivery' && !step.done && setup.lastError && <p className="mt-1.5 text-xs text-danger">{setup.lastError}。{deliveryAdvice(setup.lastError)}</p>}</div>
          {!step.done && <Link href={actions[step.key].href} aria-label={`${actions[step.key].label}：${stepText[step.key].title}`} className={`btn shrink-0 self-start ${current ? 'btn-primary' : 'btn-secondary'}`}>{actions[step.key].label}</Link>}
        </div>
      </li>
    })}</ol>
  </Card>
}

const guideUrl = 'https://github.com/lc-cn/AccessHub/blob/master/docs/purchase-events.md'
/** 项目那边要填的、不保密的值。 */
function ConnectionCard({ project }: { project: Project }) {
  const values = [['AccessHub 地址', window.location.origin], ['项目编码', project.code], ['拉取接口', `${window.location.origin}/api/downstream/v1/events`]]
  return <Card title="填到项目里的参数" description="和凭据一起填到项目的配置里。">
    <dl className="space-y-3 text-sm">{values.map(([label, value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd translate="no"><CopyText value={value} label={label}/></dd></div>)}</dl>
    <a href={guideUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex min-h-8 items-center gap-1 rounded text-sm text-primary underline-offset-4 hover:underline pointer-coarse:min-h-11">给开发者的接入说明<ExternalLink size={13} aria-hidden/></a>
  </Card>
}

function ProjectSettings({ project, onSaved }: { project: Project; onSaved: () => Promise<void> }) {
  const url = `/api/admin/projects/${encodeURIComponent(project.id)}`
  const saved = { name: project.name, code: project.code, webhookUrl: project.webhookUrl ?? '', siteUrl: project.siteUrl ?? '' }
  const save = async (patch: Partial<typeof saved & { enabled: boolean }>) => { await sendJson(url, 'PATCH', { ...saved, enabled: project.enabled, ...patch }); await onSaved() }
  const form = useCardForm(saved, save)
  const [credentials, setCredentials] = useState<Credentials | null>(null)
  const [leaked, setLeaked] = useState(false)
  const [issuing, setIssuing] = useState(false)
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const issue = async () => {
    try {
      const { token, signingSecret } = await sendJson<Credentials>(`${url}/credentials`, 'POST', { leaked })
      setCredentials({ token, signingSecret }); setLeaked(false); window.scrollTo({ top: 0 }); await onSaved()
    } catch (error) { if (!reauthenticateFor(error)) throw error }
  }
  const revokeReplaced = async () => {
    try { await sendJson(`${url}/credentials`, 'DELETE'); await onSaved() } catch (error) { if (!reauthenticateFor(error)) throw error }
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
      <Field label="通知地址（可选）" hint="项目接收购买通知的完整地址，必须是公网 HTTPS，不能带查询参数。留空时由项目自行拉取。"><input className="access-input font-mono" inputMode="url" value={form.value.webhookUrl} onChange={(event) => form.edit({ webhookUrl: event.target.value })} placeholder="https://app.example.com/webhooks/accesshub"/></Field>
      <Field label="服务网址（可选）" hint="用户使用这个项目的网页。填写后，兑换成功时会显示前往它的按钮。"><input className="access-input font-mono" inputMode="url" value={form.value.siteUrl} onChange={(event) => form.edit({ siteUrl: event.target.value })} placeholder="https://app.example.com"/></Field>
    </FormCard>
    <DangerCard>
      {project.tokenPrefix && <DangerRow title="更换凭据" detail="生成新的 Token 和签名密钥。旧的还能用 24 小时，请在这期间换到项目里。"><ConfirmDialog title={`更换“${project.name}”的凭据`} description={leaked ? '新凭据立即可用，之前的凭据全部立即失效。项目换上新凭据之前，会收不到购买结果。' : '新凭据立即可用，旧凭据 24 小时后失效，期间两份都有效。'} confirmLabel="更换凭据" pendingLabel="正在更换…" onConfirm={issue} trigger={<button type="button" className="btn btn-danger-quiet"><RefreshCw size={15} aria-hidden/>更换凭据</button>}><label className="mt-4 flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border px-3 py-2.5 text-sm"><input type="checkbox" className="size-4 shrink-0 accent-primary" checked={leaked} onChange={(event) => setLeaked(event.target.checked)}/>旧凭据已泄露，立即停用</label></ConfirmDialog></DangerRow>}
      {project.replacedCredentials.length > 0 && <DangerRow title="停用旧凭据" detail={`${project.replacedCredentials.map((item) => `${item.tokenPrefix ?? '旧凭据'} 有效到 ${formatTime(item.expiresAt)}`).join('；')}。`}><ConfirmDialog title={`停用“${project.name}”的旧凭据`} description="旧的 Token 和签名密钥会立即失效，不能恢复。请先确认项目已经换上新凭据，否则它会收不到购买结果。" confirmLabel="停用旧凭据" pendingLabel="正在停用…" onConfirm={revokeReplaced} trigger={<button type="button" className="btn btn-danger-quiet">停用旧凭据</button>}/></DangerRow>}
      {project.enabled
        ? <DangerRow title="停用项目" detail="停用后不再通知，项目也不能拉取，它的兑换码暂时不能兑换。"><ConfirmDialog title={`停用“${project.name}”`} description="项目会停止接收购买结果，用户暂时不能兑换它的商品。没有送达的通知会保留，重新启用后继续发送。" confirmLabel="停用项目" pendingLabel="正在停用…" onConfirm={() => save({ enabled: false })} trigger={<button type="button" className="btn btn-danger-quiet">停用项目</button>}/></DangerRow>
        : <DangerRow title="启用项目" detail="启用后继续发送没有送达的通知，用户也可以兑换它的商品。"><ConfirmDialog tone="primary" title={`启用“${project.name}”`} description="启用后会继续发送没有送达的通知，用户也可以兑换它的商品。" confirmLabel="启用项目" pendingLabel="正在启用…" onConfirm={() => save({ enabled: true })} trigger={<button type="button" className="btn btn-secondary">启用项目</button>}/></DangerRow>}
    </DangerCard>
  </div>
}

/** 凭据只在生成时完整显示一次，所以离开这张卡片前一直保留。 */
function Credential({ project, credentials, onClose, children }: { project: Project; credentials: Credentials | null; onClose: () => void; children?: ReactNode }) {
  return <Card title="凭据" description="由 AccessHub 生成，再填到项目的配置里。生成前可能需要到 ProfileHub 确认身份。" action={children}>
    {credentials ? <div role="status" className="rounded-xl border border-success/30 bg-success-soft p-4">
      <div className="flex items-start justify-between gap-3"><div><p className="flex items-center gap-2 text-sm font-semibold text-success"><ShieldCheck size={16} aria-hidden/>请立即保存这两项内容</p><p className="mt-1 text-xs text-success">完整内容只显示这一次。关闭后看不到，只能重新更换。</p></div><button type="button" onClick={onClose} aria-label="关闭凭据" className="btn btn-ghost btn-icon -mr-2 -mt-2 shrink-0"><X size={16} aria-hidden/></button></div>
      <dl className="mt-3 space-y-3 text-sm">{([['API Token', '项目用它拉取购买结果，以 ahp_ 开头', credentials.token], ['签名密钥', '项目用它确认通知来自 AccessHub，以 ahs_ 开头', credentials.signingSecret]] as const).map(([label, use, value]) => <div key={label} className="rounded-xl bg-card px-3 py-2"><dt><span className="font-medium">{label}</span><span className="block text-xs text-muted-foreground">{use}</span></dt><dd translate="no" className="mt-1"><CopyText value={value} label={label}/></dd></div>)}</dl>
      <CopyEnvironment project={project} credentials={credentials}/>
    </div> : <p className="text-sm">{project.tokenPrefix ? <>当前 Token 以 <code>{project.tokenPrefix}</code> 开头。</> : '还没有凭据，项目暂时不能接收购买结果。'}</p>}
  </Card>
}

function CopyEnvironment({ project, credentials }: { project: Project; credentials: Credentials }) {
  const { copied, copy } = useCopied()
  const text = [`ACCESSHUB_URL=${window.location.origin}`, `ACCESSHUB_APPLICATION=${project.code}`, `ACCESSHUB_TOKEN=${credentials.token}`, `ACCESSHUB_SIGNING_SECRET=${credentials.signingSecret}`].join('\n')
  useUnsavedWarning(true, '凭据只显示这一次，离开后看不到。已经保存好了吗？')
  return <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><p className="text-xs text-success">也可以连同地址和项目编码一起复制。变量名以项目的说明为准。</p><button type="button" onClick={() => void copy(text)} className="btn btn-secondary shrink-0">{copied ? <Check size={15} aria-hidden/> : <Copy size={15} aria-hidden/>}{copied ? '已复制' : '复制为环境变量'}</button></div>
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
      { label: '状态', cell: (event) => <div className="min-w-0"><StatusBadge of={purchaseDeliveries} value={event.deliveryStatus}/>{event.deliveryAttempts > 0 && <p className="mt-1 text-2xs text-muted-foreground">尝试了 {event.deliveryAttempts} 次</p>}{event.lastError && <p className="mt-1 line-clamp-2 max-w-72 text-2xs text-danger">{event.lastError}</p>}{event.lastError && event.deliveryStatus !== 'delivered' && <p className="mt-1 max-w-72 text-2xs text-muted-foreground">{deliveryAdvice(event.lastError)}</p>}</div> },
      { label: '操作', action: true, cell: (event) => <span className="inline-flex flex-wrap justify-end gap-2 max-md:[&>*]:flex-1">
        <button type="button" disabled={Boolean(busy || blocker) || event.deliveryStatus === 'delivering'} title={blocker || undefined} aria-label={`重新通知第 ${event.sequence} 条`} onClick={() => void act(event, 'retry')} className="btn btn-secondary px-3">{busy === event.id ? '正在处理…' : '重新通知'}</button>
        {event.type === 'purchase.completed' && !revoked.has(event.grantId) && <ConfirmDialog title="撤销这次购买" description={<><span className="block break-all font-mono text-xs">{event.data.product}，{event.data.months} 个月</span><span className="mt-2 block">“{project.name}”会收到通知，收回这次购买开通的内容。撤销后不能恢复，也不会退款。需要退款请在支付渠道处理。</span></>} confirmLabel="撤销购买" pendingLabel="正在撤销…" onConfirm={() => act(event, 'revoke')} trigger={<button type="button" disabled={Boolean(busy)} aria-label={`撤销第 ${event.sequence} 条购买`} className="btn btn-danger-quiet px-3">撤销</button>}/>}
      </span> },
    ]}/> : <Empty title="还没有购买通知" detail="用户兑换这个项目的商品后，会显示在这里。"/>}
  </>
}
