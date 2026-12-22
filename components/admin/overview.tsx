'use client'

import Link from 'next/link'
import { ArrowRight, CircleCheck } from 'lucide-react'
import type { AdminOverviewData } from '@/components/access-hub/types'
import { LoadError } from '@/components/access-hub/ui'
import { formatFull, formatMoney, formatNumber, formatPercent, formatTime } from './format'
import { useApi } from './hooks'
import { Card, DetailSkeleton, Figures, PageHeader } from './page'
import { Badge, deliveryStatuses, StatusBadge } from './status'
import { DataTable, NameCell } from './table'

const attentionKinds = { delivery_unknown: '核对私信', provider_event_failed: '付款通知失败', dead_letter: '后台任务失败', outbox_failed: '内部消息失败', project_event_failed: '购买通知失败' }

export function OverviewPage() {
  const { data, error, reload } = useApi<AdminOverviewData>('/api/admin/overview')
  if (!data) return error ? <LoadError message={error} onRetry={() => void reload()}/> : <DetailSkeleton/>
  const { traffic, customers, commerce, catalog, operations } = data
  return <>
    <PageHeader title="概览" description={<>更新于 {formatTime(data.generatedAt)}</>}/>
    {error && <p role="alert" className="mb-5 rounded-xl bg-danger-soft px-3 py-2.5 text-sm text-danger">没有读取到最新数据，下面是之前的内容。{error}</p>}
    <div className="space-y-6">
      <section aria-labelledby="attention-title" data-tone={operations.totalAttention ? 'coral' : 'moss'} className="soft-card overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-4"><h2 id="attention-title" className="text-base font-semibold">需要处理</h2>{operations.totalAttention > 0 && <Badge tone="danger">{formatNumber(operations.totalAttention)} 项</Badge>}</div>
        {data.attention.length ? <><ul className="divide-y divide-border border-t border-border">{data.attention.map((item) => <li key={`${item.kind}:${item.id}`}><Link href={item.href} className="group flex min-h-14 items-center gap-4 px-5 py-2.5 -outline-offset-2! hover:bg-muted/50"><span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="text-sm font-medium">{item.title}</span><Badge tone={item.kind === 'delivery_unknown' ? 'warning' : 'danger'}>{attentionKinds[item.kind]}</Badge></span><span className="mt-0.5 block truncate text-xs text-muted-foreground">{item.detail}</span></span><time dateTime={item.occurredAt} title={formatFull(item.occurredAt)} className="shrink-0 text-xs tabular-nums text-muted-foreground max-sm:hidden">{formatTime(item.occurredAt)}</time><ArrowRight size={15} aria-hidden className="shrink-0 text-muted-foreground group-hover:text-primary"/></Link></li>)}</ul>
          {operations.totalAttention > data.attention.length && <p className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border px-5 py-3 text-sm text-muted-foreground">只显示最近 {data.attention.length} 项。查看全部：<Link href="/admin/orders?status=attention" className="rounded text-primary underline-offset-4 hover:underline">订单</Link><Link href="/admin/orders?tab=events&status=failed" className="rounded text-primary underline-offset-4 hover:underline">付款通知</Link><Link href="/admin/logs?tab=tasks" className="rounded text-primary underline-offset-4 hover:underline">失败任务</Link><Link href="/admin/projects" className="rounded text-primary underline-offset-4 hover:underline">项目</Link></p>}</>
          : <p className="flex items-center gap-2 border-t border-border px-5 py-4 text-sm text-muted-foreground"><CircleCheck size={17} aria-hidden className="text-success"/>没有需要处理的事，订单和后台任务都正常。</p>}
      </section>

      <Figures items={[
        { label: '24 小时请求', value: formatNumber(traffic.requests24h), detail: traffic.requests24h ? `${formatPercent(traffic.successes24h, traffic.requests24h)} 成功，${formatNumber(traffic.activeUsers24h)} 位用户` : '没有调用', href: '/admin/usage' },
        { label: '24 小时订单', value: formatNumber(commerce.orders24h), detail: commerce.orders24h ? `${formatNumber(commerce.fulfilledOrders24h)} 个已完成` : '没有新订单', href: '/admin/orders' },
        { label: '生效订阅', value: formatNumber(commerce.activeSubscriptions), detail: commerce.expiring7d ? `${formatNumber(commerce.expiring7d)} 个在 7 天内到期` : '7 天内没有到期', href: '/admin/plans?tab=subscriptions&status=active' },
        { label: '用户', value: formatNumber(customers.total), detail: `近 7 天新增 ${formatNumber(customers.new7d)} 位`, href: '/admin/users' },
      ]}/>

      <Card title="最近订单" action={<Link href="/admin/orders" className="inline-flex min-h-8 items-center gap-1 rounded text-sm text-primary underline-offset-4 hover:underline">全部订单<ArrowRight size={14} aria-hidden/></Link>} flush={data.recentOrders.length > 0}>{data.recentOrders.length ? <DataTable label="最近订单" rows={data.recentOrders} href={(order) => `/admin/orders/${encodeURIComponent(order.id)}`} columns={[
        { label: '商品', cell: (order) => <NameCell href={`/admin/orders/${encodeURIComponent(order.id)}`} name={order.externalOfferTitle || '未命名商品'} detail={order.externalOrderId || order.id}/> },
        { label: '交付', cell: (order) => <StatusBadge of={deliveryStatuses} value={order.deliveryStatus}/> },
        { label: '下单时间', cell: (order) => <time dateTime={order.createdAt} title={formatFull(order.createdAt)} className="tabular-nums">{formatTime(order.createdAt)}</time> },
        { label: '金额', numeric: true, cell: (order) => formatMoney(order.currency, order.amount) },
      ]}/> : <p className="text-sm text-muted-foreground">还没有订单。</p>}</Card>

      <nav aria-label="常用入口" className="grid grid-cols-1 gap-3 sm:grid-cols-3">{([
        ['/admin/services/new', '新增服务', `${formatNumber(catalog.enabledServices)} 个服务、${formatNumber(catalog.enabledApis)} 个 API 正在启用`],
        ['/admin/skus?tab=codes', '生成兑换码', '手动生成一批，发给用户'],
        ['/admin/users', '补发权益', '找到用户后补发计划或 Credits'],
      ] as const).map(([href, title, detail]) => <Link key={title} href={href} className="soft-card flex items-center justify-between gap-3 px-4 py-3"><span className="min-w-0"><span className="block text-sm font-medium">{title}</span><span className="block text-2xs text-muted-foreground">{detail}</span></span><ArrowRight size={15} aria-hidden className="shrink-0 text-muted-foreground"/></Link>)}</nav>
    </div>
  </>
}
