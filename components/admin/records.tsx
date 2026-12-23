'use client'

import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Notice } from '@/components/access-hub/ui'
import type { NoticeValue } from '@/components/access-hub/ui'
import type { CommerceDeadLetter, CommerceOperationsData } from '@/components/access-hub/types'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { messageOf, pageOf, sendJson, useAdminList, useApi, useListState } from './hooks'
import type { ListItem } from './hooks'
import { PageHeader, Tabs } from './page'
import { deadLetterStatuses, StatusBadge } from './status'
import { Day, Filter, ListView, NameCell, SelectionBar, statusOptions, Toolbar, useSelection } from './table'
import type { Column } from './table'

type View = 'logs' | 'tasks'
export function RecordsPage({ view }: { view: View }) {
  const { data } = useApi<CommerceOperationsData>('/api/admin/operations')
  return <>
    <PageHeader title="运行记录" description="查看谁在什么时候做了什么，以及需要重试的后台任务。"/>
    <Tabs label="运行记录" items={[{ href: '/admin/logs', label: '操作日志', current: view === 'logs' }, { href: '/admin/logs?tab=tasks', label: '失败任务', current: view === 'tasks', count: data?.summary.pendingDeadLetters }]}/>
    {view === 'tasks' ? <FailedTasks/> : <Logs/>}
  </>
}

const actions: Record<string, string> = {
  'account.api_key.created': '创建了 API Key', 'account.api_key.revoked': '撤销了 API Key', 'account.api_key.rotated': '更换了 API Key', 'account.email.change_requested': '申请更换邮箱', 'account.email.verification_sent': '发送了邮箱验证', 'account.email.verified': '验证了邮箱',
  'account.identity.unlinked': '解绑了登录方式', 'account.password.reset_completed': '重设了密码', 'account.password.reset_requested': '申请重设密码', 'account.session.revoked': '退出了一台设备', 'account.sessions.revoked_all': '退出了全部设备',
  'api_service.created': '新增了服务', 'api_service.updated': '修改了服务', 'service_api.created': '新增了 API', 'service_api.imported': '导入了 API', 'service_api.updated': '修改了 API',
  'code.redeemed': '兑换了兑换码', 'codes.generated': '生成了兑换码', 'commerce.dead_letter_replayed': '重试了后台任务',
  'order.received': '收到订单', 'order.retried': '重新处理了订单', 'order.delivery_reconciled_sent': '确认私信已送达', 'order.delivery_reconciled_retry': '安排重新发送私信',
  'permission.created': '新建了 API 权益', 'permission.updated': '修改了 API 权益', 'plan.created': '新建了计划', 'plan.updated': '修改了计划', 'plan.benefits_updated': '调整了计划的 API 权益',
  'project.credentials_issued': '生成了项目凭据', 'project.replaced_credentials_revoked': '停用了旧的项目凭据', 'project_purchase.revoked': '撤销了项目购买', 'provider_mapping.saved': '保存了渠道商品', 'provider_mapping.deleted': '删除了渠道商品',
  'sku.created': '新建了商品', 'sku.updated': '修改了商品', 'subscription.transitioned': '更改了订阅状态', 'user.account_disabled': 'ProfileHub 停用了账号', 'user.account_restored': '账号恢复了登录', 'user.suspended': '暂停了用户的使用', 'user.resumed': '恢复了用户的使用', 'user.api_key.revoked': '撤销了用户的 API Key', 'user.credits.granted': '补发了 Credits', 'user.entitlement.granted': '补发了计划',
}
const resources: Record<string, { label: string }> = {
  account: { label: '账号' }, user: { label: '用户' }, order: { label: '订单' }, redeem_code: { label: '兑换码' }, subscription: { label: '订阅' }, subscription_plan: { label: '计划' }, permission: { label: 'API 权益' }, sku: { label: '商品' },
  offer_mapping: { label: '渠道商品' }, api_service: { label: '服务' }, service_api: { label: 'API' }, project: { label: '项目' }, provider_event: { label: '付款通知' }, commerce_dead_letter: { label: '后台任务' },
}
const pages: Record<string, string> = { user: '/admin/users/', order: '/admin/orders/', subscription_plan: '/admin/plans/', permission: '/admin/permissions/', sku: '/admin/skus/', api_service: '/admin/services/', project: '/admin/projects/' }

const logColumns: Column<ListItem<'logs'>>[] = [
  { label: '操作', cell: (item) => <NameCell name={actions[item.action] ?? item.action} detail={item.detail}/> },
  { label: '操作人', cell: (item) => item.actorId ? <NameCell href={`/admin/users/${encodeURIComponent(item.actorId)}`} name={item.actorName || '已删除的用户'}/> : '系统' },
  { label: '对象', cell: (item) => { const label = resources[item.resourceType]?.label ?? item.resourceType; return item.resourceId && pages[item.resourceType] ? <NameCell href={`${pages[item.resourceType]}${encodeURIComponent(item.resourceId)}`} name={label}/> : label } },
  { label: '时间', sort: 'createdAt', cell: (item) => <Day time value={item.createdAt}/> },
]
function Logs() {
  const list = useListState('/admin/logs')
  const { data, error, loading, reload } = useAdminList('logs', list)
  const known = Object.keys(resources).filter((type) => data?.counts[type] || list.get('status') === type)
  return <>
    <Toolbar list={list} placeholder="搜索详情、对象编号或操作人" total={data?.total}><Filter list={list} name="status" label="对象" all="全部对象" options={statusOptions(resources, data?.counts, known)}/></Toolbar>
    <ListView label="操作日志" list={list} data={data} error={error} loading={loading} onRetry={() => void reload()} columns={logColumns} defaultSort="-createdAt" empty={{ title: '还没有操作日志', detail: '管理员的修改、用户的兑换和订单处理都会记在这里。' }}/>
  </>
}

const blockedReason = (item: CommerceDeadLetter) => !item.replayable ? '内容不完整，不能重试' : item.status !== 'pending' ? '已经处理过' : ''
function FailedTasks() {
  const list = useListState('/admin/logs?tab=tasks')
  const { data, error, loading, reload } = useApi<CommerceOperationsData>('/api/admin/operations')
  const selection = useSelection(['q', 'status', 'page'].map(list.get).join('\n'))
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const status = list.get('status')
  const all = data?.deadLetters ?? []
  const page = data && pageOf(all, list, (item) => `${item.messageId} ${item.queueName} ${item.lastError ?? ''}`, { failedAt: (item) => item.failedAt }, (item) => !status || item.status === status)
  const counts = all.reduce<Record<string, number>>((sum, item) => ({ ...sum, [item.status]: (sum[item.status] ?? 0) + 1 }), {})
  const chosen = (page?.items ?? []).filter((item) => selection.selected.has(item.id) && !blockedReason(item))

  const replay = async (id: string) => { await sendJson(`/api/admin/operations/${encodeURIComponent(id)}/replay`, 'POST') }
  const replayOne = async (item: CommerceDeadLetter) => { setNotice(null); await replay(item.id); setNotice({ tone: 'success', text: '任务已重新执行。' }); await reload() }
  const replayChosen = async () => {
    const failures: Array<{ id: string; text: string }> = []
    setNotice(null)
    try {
      for (const [index, item] of chosen.entries()) {
        setBusy(`正在重试 ${index + 1} / ${chosen.length}`)
        try { await replay(item.id) } catch (reason) { failures.push({ id: item.id, text: `${item.messageId}：${messageOf(reason, '重试失败')}` }) }
      }
    } finally { setBusy('') }
    const done = chosen.length - failures.length
    setNotice(failures.length ? { tone: 'error', text: `成功 ${done} 项，失败 ${failures.length} 项。${failures.slice(0, 5).map((item) => item.text).join('；')}` } : { tone: 'success', text: `${done} 项任务已重新执行。` })
    await reload(); selection.change(new Set(failures.map((item) => item.id)))
  }
  const columns: Column<CommerceDeadLetter>[] = [
    { label: '任务', cell: (item) => <NameCell name={<code className="text-xs">{item.messageId}</code>} detail={item.queueName}/> },
    { label: '状态', cell: (item) => <div className="min-w-0"><StatusBadge of={deadLetterStatuses} value={item.status}/>{item.lastError && <p className="mt-1 line-clamp-2 max-w-96 text-2xs text-danger">{item.lastError}</p>}</div> },
    { label: '尝试次数', numeric: true, cell: (item) => item.deliveryAttempts },
    { label: '失败时间', sort: 'failedAt', cell: (item) => <Day time value={item.failedAt}/> },
    { label: '操作', action: true, cell: (item) => blockedReason(item) ? null : <ConfirmDialog tone="primary" title="重试这个任务" description={<>任务 <code>{item.messageId}</code> 会重新执行一次。每个任务只能重试一次，请先确认失败原因已经解决。</>} confirmLabel="重试任务" pendingLabel="正在重试…" onConfirm={() => replayOne(item)} trigger={<button type="button" aria-label={`重试 ${item.messageId}`} className="btn btn-secondary px-3">重试</button>}/> },
  ]
  return <>
    <Toolbar list={list} placeholder="搜索任务编号或失败原因" total={page?.total}><Filter list={list} name="status" label="状态" all="全部状态" options={statusOptions(deadLetterStatuses, data ? counts : undefined)}/></Toolbar>
    {notice && <div className="mb-3"><Notice value={notice}/></div>}
    <ListView label="失败任务" list={list} data={page} error={error} loading={loading} onRetry={() => void reload()} columns={columns} defaultSort="-failedAt" selection={{ selected: selection.selected, change: selection.change, nameOf: (item) => item.messageId, blocked: blockedReason }} empty={{ title: '没有失败的任务', detail: '自动重试多次仍然失败的后台任务会出现在这里，等你确认原因后重试。' }}/>
    <SelectionBar count={chosen.length} onClear={selection.clear} busy={busy}><ConfirmDialog tone="primary" title={`重试 ${chosen.length} 个任务`} description={<>每个任务只能重试一次，请先确认失败原因已经解决。<span className="mt-2 block break-all font-mono text-xs">{chosen.slice(0, 5).map((item) => item.messageId).join('、')}{chosen.length > 5 && ` 等 ${chosen.length} 个`}</span></>} confirmLabel="重试任务" pendingLabel={busy || '正在重试…'} onConfirm={replayChosen} trigger={<button type="button" disabled={Boolean(busy)} className="btn btn-primary px-3"><RotateCcw size={15} aria-hidden/>重试</button>}/></SelectionBar>
  </>
}
