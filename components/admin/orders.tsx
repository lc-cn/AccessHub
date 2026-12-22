'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Notice } from '@/components/access-hub/ui'
import type { NoticeValue } from '@/components/access-hub/ui'
import { formatMoney, providerName } from './format'
import { messageOf, sendJson, useAdminList, useListState } from './hooks'
import type { ListItem } from './hooks'
import { PageHeader, Tabs } from './page'
import { eventStatuses, lifecycles, paymentStatuses, StatusBadge } from './status'
import { Day, Filter, ListView, NameCell, statusOptions, Toolbar } from './table'
import type { Column } from './table'

type View = 'orders' | 'payments' | 'events'
const orderHref = (id: string) => `/admin/orders/${encodeURIComponent(id)}`

export function OrdersPage({ view }: { view: View }) {
  return <>
    <PageHeader title="订单" description="付款后系统会自动发放兑换码并发送私信，需要人工处理的订单会标出来。"/>
    <Tabs label="订单" items={[{ href: '/admin/orders', label: '订单', current: view === 'orders' }, { href: '/admin/orders?tab=payments', label: '支付', current: view === 'payments' }, { href: '/admin/orders?tab=events', label: '付款通知', current: view === 'events' }]}/>
    {view === 'payments' ? <Payments/> : view === 'events' ? <Events/> : <Orders/>}
  </>
}

const orderColumns: Column<ListItem<'orders'>>[] = [
  { label: '商品', cell: (order) => <NameCell href={orderHref(order.id)} name={order.externalOfferTitle || order.skuName || '未命名商品'} detail={order.externalOrderId || order.id}/> },
  { label: '状态', cell: (order) => <div className="min-w-0"><StatusBadge of={lifecycles} value={order.lifecycle}/>{order.lifecycle === 'failed' && order.error && <p className="mt-1 line-clamp-2 max-w-72 text-2xs text-danger">{order.error}</p>}</div> },
  { label: '兑换码', cell: (order) => order.codeCount ? `${order.redeemedCount} / ${order.codeCount} 已兑换` : <span className="text-muted-foreground">未发放</span> },
  { label: '渠道', cell: (order) => providerName(order.providerId) },
  { label: '下单时间', sort: 'createdAt', cell: (order) => <Day value={order.createdAt}/> },
  { label: '金额', numeric: true, cell: (order) => formatMoney(order.currency, order.amount) },
]

function Orders() {
  const list = useListState('/admin/orders')
  const { data, error, loading, reload } = useAdminList('orders', list)
  return <>
    <Toolbar list={list} placeholder="搜索订单号、商品或兑换码" total={data?.total}><Filter list={list} name="status" label="状态" all="全部状态" options={[{ value: 'attention', label: `需要处理${data ? `（${data.counts.attention ?? 0}）` : ''}` }, ...statusOptions(lifecycles, data?.counts)]}/></Toolbar>
    <ListView label="订单" list={list} data={data} error={error} loading={loading} onRetry={() => void reload()} columns={orderColumns} defaultSort="-createdAt" href={(order) => orderHref(order.id)} empty={{ title: '还没有订单', detail: '用户在爱发电付款后，订单会自动出现在这里。第一次使用请先连接渠道商品。', action: <Link href="/admin/skus?tab=mappings" className="btn btn-secondary">连接渠道商品</Link> }}/>
  </>
}

const paymentColumns: Column<ListItem<'payments'>>[] = [
  { label: '订单', cell: (item) => <NameCell href={orderHref(item.orderId)} name={item.orderTitle || '未命名商品'} detail={item.externalPaymentId || item.id}/> },
  { label: '状态', cell: (item) => <StatusBadge of={paymentStatuses} value={item.status}/> },
  { label: '渠道', cell: (item) => providerName(item.providerId) },
  { label: '支付时间', cell: (item) => <Day value={item.paidAt}/> },
  { label: '记录时间', sort: 'createdAt', cell: (item) => <Day time value={item.createdAt}/> },
  { label: '金额', numeric: true, cell: (item) => formatMoney(item.currency, item.amount) },
]

function Payments() {
  const list = useListState('/admin/orders?tab=payments')
  const { data, error, loading, reload } = useAdminList('payments', list)
  const known = Object.keys(data?.counts ?? {}).filter((status) => status in paymentStatuses)
  return <>
    <Toolbar list={list} placeholder="搜索支付单号、订单号或商品" total={data?.total}><Filter list={list} name="status" label="状态" all="全部状态" options={statusOptions(paymentStatuses, data?.counts, known)}/></Toolbar>
    <ListView label="支付" list={list} data={data} error={error} loading={loading} onRetry={() => void reload()} columns={paymentColumns} defaultSort="-createdAt" href={(item) => orderHref(item.orderId)} empty={{ title: '还没有支付记录', detail: '付款确认后，金额和支付结果会记在这里。' }}/>
  </>
}

function Events() {
  const list = useListState('/admin/orders?tab=events')
  const { data, error, loading, reload } = useAdminList('afdian-events', list)
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const retry = async (id: string) => {
    setBusy(id); setNotice(null)
    try {
      const { result } = await sendJson<{ result: { outcome: string; error?: string } }>(`/api/admin/afdian-events/${encodeURIComponent(id)}/retry`, 'POST')
      const undelivered = result.outcome === 'failed' || result.outcome === 'unknown'
      setNotice(undelivered ? { tone: 'error', text: `兑换码已发放，但私信没有确认送达：${result.error || '请打开订单核对'}` } : { tone: 'success', text: '付款通知已重新处理。' })
    } catch (reason) { setNotice({ tone: 'error', text: messageOf(reason, '重新处理失败') }) }
    finally { setBusy(''); await reload() }
  }
  const columns: Column<ListItem<'afdian-events'>>[] = [
    { label: '订单号', cell: (item) => <NameCell href={item.orderId ? orderHref(item.orderId) : undefined} name={<code>{item.externalEventId}</code>} detail={item.orderId ? undefined : '还没有生成订单'}/> },
    { label: '状态', cell: (item) => <div className="min-w-0"><StatusBadge of={eventStatuses} value={item.status}/>{item.error && <p className="mt-1 line-clamp-2 max-w-80 text-2xs text-danger">{item.error}</p>}</div> },
    { label: '尝试次数', numeric: true, cell: (item) => item.attemptCount },
    { label: '收到时间', sort: 'createdAt', cell: (item) => <Day time value={item.createdAt}/> },
    { label: '操作', action: true, cell: (item) => ['processed', 'ignored'].includes(item.status) ? null : <button type="button" disabled={Boolean(busy)} aria-label={`重新处理 ${item.externalEventId}`} onClick={() => void retry(item.id)} className="btn btn-secondary px-3">{busy === item.id ? '正在处理…' : '重新处理'}</button> },
  ]
  const known = Object.keys(eventStatuses).filter((status) => status !== 'workflow_started' || data?.counts[status])
  return <>
    <Toolbar list={list} placeholder="搜索订单号或失败原因" total={data?.total}><Filter list={list} name="status" label="状态" all="全部状态" options={statusOptions(eventStatuses, data?.counts, known)}/></Toolbar>
    {notice && <div className="mb-3"><Notice value={notice}/></div>}
    <ListView label="付款通知" list={list} data={data} error={error} loading={loading} onRetry={() => void reload()} columns={columns} defaultSort="-createdAt" empty={{ title: '还没有收到付款通知', detail: '用户付款后，爱发电会通知 AccessHub。处理失败的通知可以在这里重新处理。' }}/>
  </>
}
