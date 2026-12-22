'use client'

import { useMemo } from 'react'
import type { GatewayUsageReport } from '@/components/access-hub/types'
import { Empty, LoadError } from '@/components/access-hub/ui'
import { formatNumber, formatPercent, formatTime } from './format'
import { useApi, useListState } from './hooks'
import { Card, DetailSkeleton, Figures, PageHeader } from './page'
import { callOutcomes, StatusBadge } from './status'
import { DataTable, NameCell } from './table'

const ranges = ['7', '30', '90']

export function UsagePage() {
  const list = useListState('/admin/usage')
  const days = ranges.includes(list.get('days')) ? list.get('days') : '30'
  const { data, error, loading, reload } = useApi<GatewayUsageReport>(`/api/admin/usage?days=${days}`)
  const summary = data?.summary
  return <>
    <PageHeader title="用量统计" description="通过网关调用 API 的次数、成功率和计费。" action={<select aria-label="统计范围" value={days} onChange={(event) => list.set({ days: event.target.value === '30' ? '' : event.target.value })} className="access-input w-auto">{ranges.map((range) => <option key={range} value={range}>最近 {range} 天</option>)}</select>}/>
    {!data || !summary ? error ? <LoadError message={error} onRetry={() => void reload()}/> : <DetailSkeleton/> : <div aria-busy={loading} className={`space-y-6 transition-opacity ${loading && data.days !== Number(days) ? 'opacity-60' : ''}`}>
      {error && <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2.5 text-sm text-danger">没有读取到最新数据，下面是之前的内容。{error}</p>}
      <Figures items={[
        { label: '请求', value: formatNumber(summary.requests), detail: `${formatNumber(summary.activeUsers)} 位用户` },
        { label: '成功率', value: formatPercent(summary.successes, summary.requests), detail: `${formatNumber(summary.rejected)} 次被拒绝，${formatNumber(summary.upstreamErrors)} 次服务出错` },
        { label: '计费次数', value: formatNumber(summary.chargedUnits), detail: '只计成功的调用' },
        { label: '95% 的请求快于', value: `${formatNumber(summary.p95DurationMs)} ms`, detail: `平均 ${formatNumber(summary.averageDurationMs)} ms` },
      ]}/>
      {!summary.requests ? <Empty title="这段时间没有调用" detail="用户在服务中心测试，或用 API Key 调用后，这里会显示趋势和明细。"/> : <>
        <DailyRequests daily={data.daily} days={data.days}/>
        <Card title="服务" flush><DataTable label="服务用量" rows={data.services.map((item) => ({ ...item, id: item.serviceId }))} href={(item) => `/admin/services/${encodeURIComponent(item.id)}`} columns={[
          { label: '服务', cell: (item) => <NameCell href={`/admin/services/${encodeURIComponent(item.id)}`} name={item.serviceName} detail={<code>{item.serviceCode}</code>}/> },
          { label: '请求', numeric: true, cell: (item) => formatNumber(item.requests) }, { label: '成功率', numeric: true, cell: (item) => formatPercent(item.successes, item.requests) },
          { label: '计费次数', numeric: true, cell: (item) => formatNumber(item.chargedUnits) }, { label: '平均耗时', numeric: true, cell: (item) => `${formatNumber(item.averageDurationMs)} ms` },
        ]}/></Card>
        <Card title="API" description="请求最多的 API。" flush><DataTable label="API 用量" rows={data.apis.map((item) => ({ ...item, id: item.apiId }))} columns={[
          { label: 'API', cell: (item) => <NameCell name={item.apiName} detail={<code>{item.serviceCode}/{item.apiCode}</code>}/> },
          { label: '请求', numeric: true, cell: (item) => formatNumber(item.requests) }, { label: '成功率', numeric: true, cell: (item) => formatPercent(item.successes, item.requests) },
          { label: '计费次数', numeric: true, cell: (item) => formatNumber(item.chargedUnits) }, { label: '平均耗时', numeric: true, cell: (item) => `${formatNumber(item.averageDurationMs)} ms` },
        ]}/></Card>
        <Card title="用户" description="请求最多的用户。" flush><DataTable label="用户用量" rows={data.users.map((item) => ({ ...item, id: item.userId }))} href={(item) => `/admin/users/${encodeURIComponent(item.id)}`} columns={[
          { label: '用户', cell: (item) => <NameCell href={`/admin/users/${encodeURIComponent(item.id)}`} name={item.userName} detail={item.userEmail}/> },
          { label: '请求', numeric: true, cell: (item) => formatNumber(item.requests) }, { label: '成功率', numeric: true, cell: (item) => formatPercent(item.successes, item.requests) },
          { label: '计费次数', numeric: true, cell: (item) => formatNumber(item.chargedUnits) }, { label: '最近调用', cell: (item) => formatTime(item.lastCalledAt) },
        ]}/></Card>
        <Card title="最近调用" description="不记录参数、正文和密钥。" flush><DataTable label="最近调用" rows={data.recent} columns={[
          { label: 'API', cell: (item) => <NameCell name={<code className="text-xs">{item.method} {item.serviceCode}/{item.apiCode}</code>} detail={formatTime(item.createdAt)}/> },
          { label: '用户', cell: (item) => <NameCell href={`/admin/users/${encodeURIComponent(item.userId)}`} name={item.userName}/> },
          { label: '结果', cell: (item) => <div><StatusBadge of={callOutcomes} value={item.outcome}/>{item.errorCode && <p className="mt-1 text-2xs text-muted-foreground"><code>{item.errorCode}</code></p>}</div> },
          { label: '响应码', numeric: true, cell: (item) => item.responseStatus }, { label: '耗时', numeric: true, cell: (item) => `${formatNumber(item.durationMs)} ms` }, { label: '计费次数', numeric: true, cell: (item) => formatNumber(item.chargedUsageUnits) },
        ]}/></Card>
      </>}
    </div>}
  </>
}

function DailyRequests({ daily, days }: { daily: GatewayUsageReport['daily']; days: number }) {
  const bars = useMemo(() => {
    const byDate = new Map(daily.map((item) => [item.date, item]))
    const today = new Date(); today.setUTCHours(0, 0, 0, 0)
    return Array.from({ length: days }, (_, index) => { const date = new Date(today.getTime() - (days - 1 - index) * 86_400_000).toISOString().slice(0, 10); const item = byDate.get(date); return { date, successes: item?.successes ?? 0, others: (item?.requests ?? 0) - (item?.successes ?? 0) } })
  }, [daily, days])
  const max = Math.max(1, ...bars.map((bar) => bar.successes + bar.others))
  const height = (value: number) => value ? `max(2px, ${value / max * 100}%)` : '0'
  return <Card title="每日请求" description="按 UTC 日期统计。" action={<ul className="flex gap-4 text-xs text-muted-foreground"><li className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-sm bg-chart-1"/>成功</li><li className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-sm bg-chart-3"/>未成功</li></ul>}>
    <div className="flex gap-3"><div aria-hidden className="flex h-48 flex-col justify-between text-right text-2xs tabular-nums text-muted-foreground"><span>{formatNumber(max)}</span><span>0</span></div>
      <div className="min-w-0 flex-1"><div role="img" aria-label={`最近 ${days} 天每天的请求数，最高一天 ${formatNumber(max)} 次`} className={`flex h-48 items-end border-b border-border ${days > 30 ? 'gap-px' : 'gap-1'}`}>{bars.map((bar) => <div key={bar.date} title={`${bar.date}：成功 ${formatNumber(bar.successes)}，未成功 ${formatNumber(bar.others)}`} className="flex h-full min-w-0 flex-1 flex-col justify-end gap-px hover:bg-muted/60"><span className="rounded-t-sm bg-chart-3" style={{ height: height(bar.others) }}/><span className={`bg-chart-1 ${bar.others ? '' : 'rounded-t-sm'}`} style={{ height: height(bar.successes) }}/></div>)}</div>
        <div aria-hidden className="mt-2 flex justify-between text-2xs tabular-nums text-muted-foreground"><span>{bars[0]?.date.slice(5)}</span><span>{bars.at(-1)?.date.slice(5)}</span></div></div></div>
  </Card>
}
