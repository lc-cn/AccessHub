'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, Webhook } from 'lucide-react'
import type { ActivityLog, AdminData, AdminUser, Payment, ProviderEvent, Subscription } from './types'
import { Empty, ListSkeleton, LoadError, NoMatches, SearchField } from './ui'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { requestJson } from '@/lib/http-client'
import { labelPlanNames } from '@/lib/plan-tier'
import { useWorkspaceRefresh } from './workspace-data'

type Resource = 'subscriptions' | 'payments' | 'users' | 'logs' | 'afdian-events'
const meta = {
  subscriptions: { title: '订阅', description: '维护独立于支付服务的订阅生命周期。' },
  payments: { title: '支付', description: '查看所有 PSP 返回的资金交易结果。' },
  users: { title: '用户', description: '查看账户身份以及系统角色。' },
  logs: { title: '活动日志', description: '追踪管理员操作、兑换和履约事件。' },
  'afdian-events': { title: '爱发电事件', description: '查看爱发电 Webhook 的接收与处理结果。' },
} satisfies Record<Resource, { title: string; description: string }>

export function CommerceResources({ resource }: { resource: Resource }) {
  const [data, setData] = useState<AdminData | null>(null)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const load = useCallback(async () => { setLoading(true); try { setData(await requestJson<AdminData>(`/api/admin/${resource}`, { cache: 'no-store' })); setError('') } catch (reason) { setError(reason instanceof Error ? reason.message : '读取失败') } finally { setLoading(false) } }, [resource])
  useEffect(() => { void load() }, [load])
  useWorkspaceRefresh(load)
  const config = meta[resource]
  const rows = useMemo(() => {
    const source = resource === 'subscriptions' ? data && labelPlanNames(data.subscriptions, data.plans) : resource === 'payments' ? data?.payments : resource === 'users' ? data?.users : resource === 'logs' ? data?.logs : data?.providerEvents
    return (source ?? []).filter((row) => !query || JSON.stringify(row).toLowerCase().includes(query.toLowerCase()))
  }, [data, query, resource])
  const transition = async (subscriptionId: string, status: Subscription['status']) => {
    setUpdatingId(subscriptionId)
    try {
      await requestJson(`/api/admin/subscriptions/${encodeURIComponent(subscriptionId)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status }) })
      setError(''); await load()
    } finally { setUpdatingId(null) }
  }
  const retryOrder = async (eventId: string) => {
    setUpdatingId(eventId)
    try {
      const { result } = await requestJson<{ result: { outcome: string; error?: string } }>(`/api/admin/afdian-events/${encodeURIComponent(eventId)}/retry`, { method: 'POST' })
      await load()
      if (result.outcome === 'failed' || result.outcome === 'unknown') setError(`权益已发放，但私信没有确认送达：${result.error || '请在订单中核对'}`)
    } catch (reason) { await load(); setError(reason instanceof Error ? reason.message : '重试失败') }
    finally { setUpdatingId(null) }
  }
  const total = resource === 'subscriptions' ? data?.subscriptions.length : resource === 'payments' ? data?.payments.length : resource === 'users' ? data?.users.length : resource === 'logs' ? data?.logs.length : data?.providerEvents.length
  return <section><div className="mb-4 flex items-center gap-4"><SearchField value={query} onChange={setQuery} placeholder={`搜索${config.title}`}/><p className="shrink-0 text-sm text-muted-foreground tabular-nums">共 {total ?? '—'} 条</p></div>{error && data && <p role="alert" className="mb-4 rounded-xl bg-danger-soft px-3 py-2.5 text-sm text-danger">{error}</p>}{loading && !data ? <ListSkeleton/> : !data ? <LoadError message={error} onRetry={() => void load()}/> : !total ? <Empty title={`还没有${config.title}记录`} detail={config.description}/> : !rows.length ? <NoMatches query={query} onClear={() => setQuery('')}/> : <div className="space-y-2">{rows.map((row) => <ResourceRow key={row.id} resource={resource} row={row} updating={updatingId === row.id} onTransition={transition} onRetry={retryOrder}/>)}</div>}</section>
}

function ResourceRow({ resource, row, updating, onTransition, onRetry }: { resource: Resource; row: Subscription | Payment | AdminUser | ActivityLog | ProviderEvent; updating: boolean; onTransition: (id: string, status: Subscription['status']) => Promise<void>; onRetry: (id: string) => Promise<void> }) {
  if (resource === 'subscriptions') { const item = row as Subscription; return <SubscriptionRow item={item} updating={updating} onTransition={onTransition}/> }
  if (resource === 'payments') { const item = row as Payment; return <Card title={`${item.currency} ${item.amount || '0'}`} code={item.externalPaymentId || item.id} badge={<Status value={item.status}/>} detail={`订单 ${item.orderId}`} time={formatDate(item.paidAt || item.createdAt)}/> }
  if (resource === 'users') { const item = row as AdminUser; return <Link href={`/admin/users/${encodeURIComponent(item.id)}`} className="group grid grid-cols-1 gap-3 soft-card px-5 py-4 transition hover:border-tone sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"><div className="min-w-0"><div className="flex items-center gap-2"><h3 className="truncate text-sm font-medium">{item.name || '未命名用户'}</h3><Status value={item.role}/>{item.suspendedAt && <Status value="suspended"/>}</div><code className="mt-1 block truncate text-2xs text-muted-foreground">{item.email}</code><p className="mt-2 truncate text-xs text-muted-foreground">{item.id}</p></div><span className="flex items-center gap-2 text-2xs text-muted-foreground">注册于 {formatDate(item.createdAt)}<ArrowRight size={13} className="transition group-hover:translate-x-0.5 group-hover:text-primary"/></span></Link> }
  if (resource === 'logs') { const item = row as ActivityLog; return <Card title={item.action} code={item.resourceId || item.id} badge={<Status value={item.resourceType}/>} detail={item.detail || '无补充信息'} time={formatDate(item.createdAt)}/> }
  const item = row as ProviderEvent
  return <Card title={item.type} code={item.externalEventId} badge={<Status value={item.status}/>} detail={item.error || `Provider: ${item.providerId}`} time={formatDate(item.processedAt || item.createdAt)} action={['processed', 'ignored'].includes(item.status) ? undefined : <button type="button" disabled={updating} onClick={() => void onRetry(item.id)} className="btn btn-secondary">{updating ? '处理中…' : '重新处理'}</button>}/>
}
const nextStatuses: Record<Subscription['status'], Subscription['status'][]> = {
  pending_activation: ['canceled', 'expired'], trialing: ['active', 'past_due', 'paused', 'canceled', 'expired'], active: ['past_due', 'paused', 'canceled', 'expired'], past_due: ['active', 'paused', 'canceled', 'expired'], paused: ['active', 'canceled', 'expired'], canceled: [], expired: [],
}
function SubscriptionRow({ item, updating, onTransition }: { item: Subscription; updating: boolean; onTransition: (id: string, status: Subscription['status']) => Promise<void> }) {
  const [error, setError] = useState('')
  const [next, setNext] = useState<Subscription['status'] | ''>('')
  const options = nextStatuses[item.status]
  return <article className="soft-card px-5 py-4"><div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"><div className="min-w-0"><div className="flex items-center gap-2"><h3 className="truncate text-sm font-medium">{item.userName || item.userId || '等待用户激活'}</h3><Status value={item.status}/></div><code className="mt-1 block truncate text-2xs text-muted-foreground">{item.id}</code><p className="mt-2 truncate text-xs text-muted-foreground">{item.planName}{item.skuCode ? ` · ${item.skuCode}` : ''}</p></div><time className="text-2xs text-muted-foreground">{item.currentPeriodEnd ? `当前周期至 ${formatDate(item.currentPeriodEnd)}` : '尚未开始计费周期'}</time></div>{options.length > 0 && <div className="mt-4 border-t border-border pt-3"><div className="flex flex-col justify-end gap-2 sm:flex-row"><select aria-label="新的订阅状态" value={next} onChange={(event) => setNext(event.target.value as Subscription['status'] | '')} className="access-input sm:w-44"><option value="">选择状态操作</option>{options.map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}</select>{next === 'canceled' || next === 'expired' ? <ConfirmDialog title={`把订阅变更为“${statusLabel(next)}”`} description={`${item.userName || item.userId || '该用户'}的“${item.planName}”会立即终止，之后不能再恢复为生效状态。`} confirmLabel={`变更为${statusLabel(next)}`} pendingLabel="正在变更…" onConfirm={async () => { await onTransition(item.id, next); setNext('') }} trigger={<button type="button" disabled={updating} className="btn btn-danger-quiet">变更为{statusLabel(next)}</button>}/> : <button type="button" disabled={!next || updating} onClick={() => next && void onTransition(item.id, next).then(() => setNext(''), (reason) => setError(reason instanceof Error ? reason.message : '订阅状态更新失败'))} className="btn btn-secondary">{updating ? '正在变更…' : next ? `变更为${statusLabel(next)}` : '变更状态'}</button>}</div>{error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}</div>}</article>
}
function Card({ title, code, badge, detail, time, action }: { title: string; code: string; badge: React.ReactNode; detail: string; time: string; action?: React.ReactNode }) { return <article className="grid grid-cols-1 gap-3 soft-card px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"><div className="min-w-0"><div className="flex items-center gap-2"><h3 className="truncate text-sm font-medium">{title}</h3>{badge}</div><code className="mt-1 block truncate text-2xs text-muted-foreground">{code}</code><p className="mt-2 truncate text-xs text-muted-foreground">{detail}</p></div><div className="flex flex-wrap items-center justify-between gap-3"><time className="text-2xs text-muted-foreground">{time}</time>{action}</div></article> }
function Status({ value }: { value: string }) { const good = ['active', 'succeeded', 'processed', 'ignored', 'admin'].includes(value); const bad = ['failed', 'past_due', 'canceled', 'expired', 'suspended'].includes(value); return <span className={`rounded-md px-2 py-0.5 text-2xs ${good ? 'bg-success-soft text-success' : bad ? 'bg-danger-soft text-danger' : 'bg-warning-soft text-warning'}`}>{statusLabel(value)}</span> }
function statusLabel(value: string) { return ({ pending_activation: '待激活', trialing: '试用中', active: '生效中', past_due: '逾期', paused: '已暂停', canceled: '已取消', expired: '已过期', succeeded: '成功', processed: '已处理', ignored: '已忽略', failed: '失败', suspended: '已暂停使用', admin: '管理员', user: '普通用户' } as Record<string, string>)[value] || value }
function formatDate(value: string) { return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) }
