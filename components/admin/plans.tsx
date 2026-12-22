'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Field, Notice } from '@/components/access-hub/ui'
import type { Permission, Subscription } from '@/components/access-hub/types'
import { groupPlansByScope, planLabel } from '@/lib/plan-tier'
import type { Catalog } from './catalog'
import { FormDialog } from './dialogs'
import { formatNumber, formatQuota } from './format'
import { pageOf, sendJson, useAdminList, useApi, useListState, useOpen } from './hooks'
import type { ListItem, ListState } from './hooks'
import { PageHeader, Tabs } from './page'
import { Badge, StatusBadge, subscriptionStatuses } from './status'
import { Day, Filter, ListView, NameCell, statusOptions, Toolbar } from './table'
import type { Column } from './table'

type View = 'plans' | 'benefits' | 'subscriptions'
type Plan = Catalog['plans'][number]
const planHref = (plan: { id: string }) => `/admin/plans/${encodeURIComponent(plan.id)}`
const benefitHref = (benefit: { id: string }) => `/admin/permissions/${encodeURIComponent(benefit.id)}`

export function PlansPage({ view }: { view: View }) {
  return <>
    <PageHeader title="订阅计划" description="计划决定用户能调用哪些服务，以及每天、每周和每月能调用多少次。" action={view === 'plans' ? <Link href="/admin/plans/new" className="btn btn-primary"><Plus size={16} aria-hidden/>新建计划</Link> : view === 'benefits' ? <NewBenefit/> : undefined}/>
    <Tabs label="订阅计划" items={[{ href: '/admin/plans', label: '计划', current: view === 'plans' }, { href: '/admin/plans?tab=benefits', label: 'API 权益', current: view === 'benefits' }, { href: '/admin/plans?tab=subscriptions', label: '订阅记录', current: view === 'subscriptions' }]}/>
    {view === 'benefits' ? <Benefits/> : view === 'subscriptions' ? <SubscriptionsView/> : <Plans/>}
  </>
}

const planColumns: Column<Plan>[] = [
  { label: '计划', sort: 'name', cell: (plan) => <NameCell href={planHref(plan)} name={<>{plan.name}{plan.isDefault && <span className="ml-2"><Badge tone="info">默认</Badge></span>}</>} detail={plan.description}/> },
  { label: '适用范围', cell: (plan) => plan.projectName ?? '全部项目' },
  { label: '等级', sort: 'rank', numeric: true, cell: (plan) => plan.rank },
  { label: '每日次数', numeric: true, cell: (plan) => formatQuota(plan.dailyLimit) },
  { label: '每月次数', numeric: true, cell: (plan) => formatQuota(plan.monthlyLimit) },
  { label: '使用人数', sort: 'subscribers', numeric: true, cell: (plan) => formatNumber(plan.subscriberCount) },
]

function Plans() {
  const list = useListState('/admin/plans')
  const { data, error, loading, reload } = useApi<Catalog>('/api/admin/plans')
  const scopes = groupPlansByScope(data?.plans ?? [])
  const scope = list.get('scope')
  const page = data && pageOf(data.plans, list, (plan) => `${plan.name} ${plan.description} ${plan.projectName ?? ''}`, { name: (plan) => plan.name, rank: (plan) => plan.rank, subscribers: (plan) => plan.subscriberCount }, (plan) => !scope || (plan.projectId ?? 'shared') === scope)
  return <>
    <Toolbar list={list} placeholder="搜索计划名称或说明" total={page?.total}>{scopes.length > 1 && <Filter list={list} name="scope" label="适用范围" all="全部范围" options={scopes.map((group) => ({ value: group.projectId ?? 'shared', label: group.projectName ?? '共享计划' }))}/>}</Toolbar>
    <ListView label="计划" list={list} data={page} error={error} loading={loading} onRetry={() => void reload()} columns={planColumns} defaultSort="rank" href={planHref} empty={{ title: '还没有计划', detail: '第一个计划会成为默认计划，所有用户都可以使用。', action: <Link href="/admin/plans/new" className="btn btn-primary">新建计划</Link> }}/>
  </>
}

const benefitColumns: Column<Permission>[] = [
  { label: 'API 权益', sort: 'name', cell: (item) => <NameCell href={benefitHref(item)} name={item.name} detail={item.description || <code>{item.code}</code>}/> },
  { label: '编码', cell: (item) => <code className="text-xs">{item.code}</code> },
  { label: '包含它的计划', sort: 'plans', numeric: true, cell: (item) => formatNumber(item.planIds.length) },
  { label: '需要它的服务', sort: 'services', numeric: true, cell: (item) => formatNumber(item.serviceCount) },
]

function Benefits() {
  const list = useListState('/admin/plans?tab=benefits')
  const { data, error, loading, reload } = useApi<Catalog>('/api/admin/permissions')
  const page = data && pageOf(data.permissions, list, (item) => `${item.name} ${item.code} ${item.description}`, { name: (item) => item.name, plans: (item) => item.planIds.length, services: (item) => item.serviceCount })
  return <>
    <Toolbar list={list} placeholder="搜索 API 权益名称或编码" total={page?.total}/>
    <ListView label="API 权益" list={list} data={page} error={error} loading={loading} onRetry={() => void reload()} columns={benefitColumns} defaultSort="name" href={benefitHref} empty={{ title: '还没有 API 权益', detail: 'API 权益代表能调用某类服务。先新建权益，再放进计划，最后在服务里指定需要它。', action: <NewBenefit/> }}/>
  </>
}

const emptyBenefit = { name: '', code: '', description: '' }
function NewBenefit() {
  const open = useOpen()
  const [form, setForm] = useState(emptyBenefit)
  const create = async () => {
    const { permission } = await sendJson<{ permission: Permission }>('/api/admin/permissions', 'POST', { ...form, planIds: [] })
    open(benefitHref(permission))
  }
  return <FormDialog title="新建 API 权益" description="创建后再选择哪些计划包含它。" submitLabel="新建 API 权益" pendingLabel="正在新建…" onOpen={() => setForm(emptyBenefit)} onSubmit={create} trigger={<button type="button" className="btn btn-primary"><Plus size={16} aria-hidden/>新建 API 权益</button>}>
    <Field label="名称"><input required maxLength={80} className="access-input" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="调用签名服务"/></Field>
    <Field label="编码" hint="3 到 128 位小写字母、数字、点、横线或下划线，以字母开头"><input required className="access-input font-mono" value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toLowerCase() })} placeholder="service.sign.call"/></Field>
    <Field label="说明（可选）"><textarea rows={2} maxLength={500} className="access-input resize-none" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })}/></Field>
  </FormDialog>
}

function SubscriptionsView() {
  const list = useListState('/admin/plans?tab=subscriptions')
  const { data } = useApi<Catalog>('/api/admin/plans')
  return <SubscriptionList list={list} filter={<Filter list={list} name="plan" label="计划" all="全部计划" options={(data?.plans ?? []).map((plan) => ({ value: plan.id, label: planLabel(plan.name, plan.projectName) }))}/>}/>
}

type Status = Subscription['status']
const nextStatuses: Record<Status, Status[]> = {
  pending_activation: ['canceled', 'expired'], trialing: ['active', 'past_due', 'paused', 'canceled', 'expired'], active: ['past_due', 'paused', 'canceled', 'expired'], past_due: ['active', 'paused', 'canceled', 'expired'], paused: ['active', 'canceled', 'expired'], canceled: [], expired: [],
}

/** 订阅记录。给出 planId 时只列这个计划的。 */
export function SubscriptionList({ list, planId, filter }: { list: ListState; planId?: string; filter?: React.ReactNode }) {
  const { data, error, loading, reload } = useAdminList('subscriptions', list, planId ? { plan: planId } : {})
  const [notice, setNotice] = useState('')
  const columns: Column<ListItem<'subscriptions'>>[] = [
    { label: '用户', cell: (item) => <NameCell href={item.userId ? `/admin/users/${encodeURIComponent(item.userId)}` : undefined} name={item.userName || (item.userId ? '未命名用户' : '等待用户激活')} detail={item.userEmail}/> },
    ...planId ? [] : [{ label: '计划', cell: (item: ListItem<'subscriptions'>) => <NameCell href={`/admin/plans/${encodeURIComponent(item.planId)}`} name={planLabel(item.planName, item.projectName)} detail={item.skuCode}/> }],
    { label: '状态', cell: (item) => <StatusBadge of={subscriptionStatuses} value={item.status}/> },
    { label: '当前周期到', sort: 'currentPeriodEnd', cell: (item) => <Day value={item.currentPeriodEnd}/> },
    { label: '更新时间', sort: 'updatedAt', cell: (item) => <Day value={item.updatedAt}/> },
    { label: '操作', action: true, cell: (item) => nextStatuses[item.status as Status]?.length ? <ChangeStatus item={item} onChanged={async (text) => { setNotice(text); await reload() }}/> : null },
  ]
  return <>
    <Toolbar list={list} placeholder="搜索用户、计划或商品" total={data?.total}><Filter list={list} name="status" label="状态" all="全部状态" options={statusOptions(subscriptionStatuses, data?.counts)}/>{filter}</Toolbar>
    {notice && <div className="mb-3"><Notice value={{ tone: 'success', text: notice }}/></div>}
    <ListView label="订阅记录" list={list} data={data} error={error} loading={loading} onRetry={() => void reload()} columns={columns} defaultSort="-updatedAt" empty={{ title: '还没有订阅', detail: '用户购买或兑换计划后，订阅会出现在这里。' }}/>
  </>
}

const effects: Partial<Record<Status, string>> = {
  active: '订阅会恢复生效，用户可以继续使用计划。', paused: '用户暂时不能使用这份计划，之后可以恢复。', past_due: '订阅会标记为逾期，之后可以恢复。',
  canceled: '订阅会立即终止，不能再恢复。', expired: '订阅会立即终止，不能再恢复。',
}
function ChangeStatus({ item, onChanged }: { item: ListItem<'subscriptions'>; onChanged: (text: string) => Promise<void> }) {
  const [status, setStatus] = useState<Status | ''>('')
  const name = item.userName || item.userId || '待激活的用户'
  const change = async () => {
    await sendJson(`/api/admin/subscriptions/${encodeURIComponent(item.id)}`, 'PATCH', { status })
    await onChanged(`${name}的订阅已改为“${subscriptionStatuses[status].label}”。`)
  }
  return <FormDialog title="更改订阅状态" description={`${name}，${planLabel(item.planName, item.projectName)}`} submitLabel="更改状态" pendingLabel="正在更改…" disabled={!status} onOpen={() => setStatus('')} onSubmit={change} trigger={<button type="button" aria-label={`更改 ${name} 的订阅状态`} className="btn btn-secondary px-3">更改状态</button>}>
    <Field label="改为"><select required value={status} onChange={(event) => setStatus(event.target.value as Status)} className="access-input"><option value="" disabled>选择新的状态</option>{nextStatuses[item.status as Status].map((value) => <option key={value} value={value}>{subscriptionStatuses[value].label}</option>)}</select></Field>
    {status && <p className={`rounded-xl px-3 py-2.5 text-sm ${status === 'canceled' || status === 'expired' ? 'bg-danger-soft text-danger' : 'bg-muted text-foreground/85'}`}>{effects[status]}</p>}
  </FormDialog>
}
