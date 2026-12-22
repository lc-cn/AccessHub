'use client'

import { useCallback, useEffect, useState } from 'react'
import { CircleAlert, Clock3, DatabaseZap, RotateCcw } from 'lucide-react'
import type { CommerceDeadLetter, CommerceOperationsData } from './types'
import { ListSkeleton, LoadError, Metric } from './ui'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { requestJson } from '@/lib/http-client'
import { useWorkspaceRefresh } from './workspace-data'

export function Operations() {
  const [data, setData] = useState<CommerceOperationsData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    setLoading(true)
    try {
      setData(await requestJson<CommerceOperationsData>('/api/admin/operations', { cache: 'no-store' }))
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '读取运行状态失败')
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { void load() }, [load])
  useWorkspaceRefresh(load)

  const replay = async (item: CommerceDeadLetter) => {
    await requestJson(`/api/admin/operations/${encodeURIComponent(item.id)}/replay`, { method: 'POST' })
    await load()
  }

  const summary = data?.summary
  return <section>
    <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4"><Metric label="待处理死信" value={summary?.pendingDeadLetters ?? 0} alert={(summary?.pendingDeadLetters ?? 0) > 0}/><Metric label="私信结果未知" value={summary?.unknownDeliveries ?? 0} alert={(summary?.unknownDeliveries ?? 0) > 0}/><Metric label="Outbox 失败" value={summary?.failedOutbox ?? 0} alert={(summary?.failedOutbox ?? 0) > 0}/><Metric label="Webhook 失败" value={summary?.failedProviderEvents ?? 0} alert={(summary?.failedProviderEvents ?? 0) > 0}/></div>
    {error && data && <p className="mb-4 rounded-xl bg-danger-soft px-4 py-3 text-xs text-danger">{error}</p>}
    <article className="overflow-hidden soft-card"><header className="flex items-center gap-3 border-b border-border px-5 py-4"><span className="grid size-9 place-items-center rounded-xl bg-warning-soft text-warning"><DatabaseZap size={17}/></span><div><h3 className="text-sm font-semibold">持久化死信</h3><p className="mt-0.5 text-2xs text-muted-foreground">只有通过消息结构校验的记录可以重放。</p></div></header>
      {!data ? <div className="p-5">{loading ? <ListSkeleton/> : <LoadError message={error} onRetry={() => void load()}/>}</div> : !data.deadLetters.length ? <div className="px-6 py-14 text-center text-sm text-muted-foreground">没有死信记录</div> : <div className="divide-y divide-border">{data.deadLetters.map((item) => <div key={item.id} className="grid grid-cols-1 gap-4 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><code className="truncate text-xs text-foreground">{item.messageId}</code><Status item={item}/></div><p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground"><span>{item.queueName}</span><span className="inline-flex items-center gap-1"><Clock3 size={11}/>{formatDate(item.failedAt)}</span><span>投递 {item.deliveryAttempts} 次</span></p>{item.lastError && <p className="mt-2 flex items-start gap-1.5 text-2xs text-danger"><CircleAlert size={12} className="mt-0.5 shrink-0"/>{item.lastError}</p>}</div>{item.replayable && item.status === 'pending' ? <ConfirmDialog tone="primary" title="重放这条消息" description={<>消息 <code>{item.messageId}</code> 会重新执行一次。每条消息只能重放一次，请先确认失败原因已经解决。</>} confirmLabel="重放消息" pendingLabel="正在重放…" onConfirm={() => replay(item)} trigger={<button type="button" className="btn btn-secondary"><RotateCcw size={15} aria-hidden/>重放消息</button>}/> : <span className="text-xs text-muted-foreground">{item.replayable ? '已处理' : '消息结构无效，不能重放'}</span>}</div>)}</div>}
    </article>
  </section>
}

function Status({ item }: { item: CommerceDeadLetter }) { const styles = item.status === 'pending' ? 'bg-warning-soft text-warning' : item.status === 'replaying' ? 'bg-aqua-soft text-aqua' : item.status === 'replayed' ? 'bg-success-soft text-success' : 'bg-muted text-muted-foreground'; const label = item.status === 'pending' ? '待处理' : item.status === 'replaying' ? '重放中' : item.status === 'replayed' ? '已重放' : '已忽略'; return <span className={`rounded-md px-2 py-1 text-2xs font-medium ${styles}`}>{label}</span> }
function formatDate(value: string) { return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) }
