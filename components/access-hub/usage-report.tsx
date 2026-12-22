'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, BarChart3, CheckCircle2, Clock3, Coins, ServerCog, UsersRound, XCircle } from 'lucide-react'
import type { Tone } from '@/components/shell/page-heading'
import type { GatewayUsageApi, GatewayUsageReport, GatewayUsageService } from './types'
import { requestJson } from '@/lib/http-client'
import { useWorkspaceRefresh } from './workspace-data'

const ranges = [7, 30, 90] as const

export function UsageReport() {
  const [days, setDays] = useState<(typeof ranges)[number]>(30)
  const [data, setData] = useState<GatewayUsageReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    setLoading(true)
    try {
      setData(await requestJson<GatewayUsageReport>(`/api/admin/usage?days=${days}`, { cache: 'no-store' }))
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '用量报表读取失败')
    } finally {
      setLoading(false)
    }
  }, [days])
  useEffect(() => { void load() }, [load])
  useWorkspaceRefresh(load)

  const summary = data?.summary
  const successRate = summary?.requests ? summary.successes / summary.requests * 100 : 0
  return <section>
    <div className="mb-5 flex items-center justify-between gap-3 sm:justify-end"><div className="flex rounded-xl bg-card p-1">{ranges.map((range) => <button key={range} type="button" aria-pressed={days === range} onClick={() => setDays(range)} className={`rounded-lg px-3 py-2 text-xs font-medium transition ${days === range ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}>{range} 天</button>)}</div></div>
    {error && <p className="mb-4 rounded-xl bg-danger-soft px-4 py-3 text-xs text-danger">{error}</p>}
    {loading && !data ? <ReportSkeleton/> : <>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4"><Metric tone="coral" icon={Activity} label="总请求" value={formatNumber(summary?.requests)} detail={`${summary?.activeUsers ?? 0} 位活跃用户`}/><Metric tone="jade" icon={CheckCircle2} label="成功率" value={`${successRate.toFixed(1)}%`} detail={`${summary?.successes ?? 0} 次 2xx`}/><Metric tone="amber" icon={Coins} label="实际计费" value={formatNumber(summary?.chargedUnits)} detail="仅按成功计费规则结算"/><Metric tone="aqua" icon={Clock3} label="P95 延迟" value={`${formatNumber(summary?.p95DurationMs)} ms`} detail={`平均 ${formatNumber(summary?.averageDurationMs)} ms`}/></div>
      {!summary?.requests ? <EmptyReport/> : <>
        <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(300px,.6fr)]"><DailyTraffic data={data?.daily ?? []} days={days}/><Health summary={summary!}/></div>
        <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-2"><Ranking title="服务调用排行" description="按所选周期内的请求量排序" items={data?.services ?? []}/><Ranking title="API 端点排行" description="识别最常用和最慢的接口" items={data?.apis ?? []}/></div>
        <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)]"><ActiveUsers data={data!}/><RecentCalls data={data!}/></div>
      </>}
    </>}
  </section>
}

function Metric({ tone, icon: Icon, label, value, detail }: { tone: Tone; icon: typeof Activity; label: string; value: string; detail: string }) { return <article data-tone={tone} className="soft-card p-5"><div className="flex items-center justify-between"><span className="grid size-9 place-items-center rounded-xl bg-tone-soft text-tone"><Icon size={16}/></span><span className="text-2xs text-muted-foreground">{label}</span></div><p className="mt-5 text-2xl font-semibold tabular-nums text-foreground">{value}</p><p className="mt-1 text-2xs text-muted-foreground">{detail}</p></article> }

function DailyTraffic({ data, days }: { data: GatewayUsageReport['daily']; days: number }) {
  const byDate = useMemo(() => new Map(data.map((item) => [item.date, item])), [data])
  const dates = useMemo(() => {
    const end = new Date(); end.setUTCHours(0, 0, 0, 0); const start = new Date(end.getTime() - (days - 1) * 86_400_000); const result: string[] = []
    for (let cursor = start; cursor <= end; cursor = new Date(cursor.getTime() + 86_400_000)) result.push(cursor.toISOString().slice(0, 10))
    return result
  }, [days])
  const max = Math.max(1, ...data.map((item) => item.requests))
  return <article className="soft-card p-6"><SectionTitle icon={BarChart3} title="每日请求趋势" description="日期按 UTC 聚合。"/><div className="mt-4 flex gap-4 text-2xs text-muted-foreground"><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-chart-2"/>总请求</span><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-chart-1"/>成功请求</span></div><div role="img" aria-label={`最近 ${days} 天每日请求柱状图，单日最高 ${max} 次`} className="mt-4 flex h-52 items-end gap-1.5 overflow-hidden">{dates.map((date) => { const item = byDate.get(date); const requests = item?.requests ?? 0; const successes = item?.successes ?? 0; return <div key={date} className="group flex h-full min-w-0 flex-1 items-end justify-center gap-px" title={`${date} · ${requests} 请求 · ${successes} 成功`}><span className="w-1/2 min-w-[2px] rounded-t bg-chart-2/70 transition-colors group-hover:bg-chart-2" style={{ height: `${Math.max(requests ? 5 : 0, requests / max * 100)}%` }}/><span className="w-1/2 min-w-[2px] rounded-t bg-chart-1 transition-colors" style={{ height: `${Math.max(successes ? 5 : 0, successes / max * 100)}%` }}/></div>})}</div><div className="mt-3 flex justify-between text-2xs text-muted-foreground"><span>{dates[0]?.slice(5)}</span><span>{dates.at(-1)?.slice(5)}</span></div></article>
}

function Health({ summary }: { summary: GatewayUsageReport['summary'] }) { const rows = [{ label: '成功', value: summary.successes, color: 'bg-chart-1' }, { label: '请求被拒绝', value: summary.rejected, color: 'bg-chart-2' }, { label: '上游或网关错误', value: summary.upstreamErrors, color: 'bg-chart-3' }]; return <article className="dark deep-card p-6 text-white"><SectionTitle icon={Activity} title="请求健康度" description="区分正常响应、权限/配额拒绝与服务错误。" dark/><div className="mt-7 space-y-5">{rows.map((row) => { const ratio = summary.requests ? row.value / summary.requests * 100 : 0; return <div key={row.label}><div className="flex justify-between text-xs"><span className="text-muted-foreground">{row.label}</span><span className="font-mono tabular-nums">{row.value} · {ratio.toFixed(1)}%</span></div><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-foreground/10"><div className={`h-full rounded-full ${row.color}`} style={{ width: `${ratio}%` }}/></div></div>})}</div></article> }

function Ranking({ title, description, items }: { title: string; description: string; items: Array<GatewayUsageService | GatewayUsageApi> }) { const max = Math.max(1, ...items.map((item) => item.requests)); return <article className="soft-card p-6"><SectionTitle icon={ServerCog} title={title} description={description}/><div className="mt-5 space-y-4">{items.length ? items.map((item) => { const api = 'apiCode' in item; const label = api ? `${item.serviceCode} / ${item.apiCode}` : item.serviceName; const rate = item.requests ? item.successes / item.requests * 100 : 0; return <div key={api ? item.apiId : item.serviceId}><div className="flex items-center justify-between gap-3"><div className="min-w-0"><p className="truncate text-xs font-medium text-foreground">{label}</p><p className="mt-1 text-2xs text-muted-foreground">{rate.toFixed(1)}% 成功 · 平均 {item.averageDurationMs} ms · {item.chargedUnits} 单位</p></div><strong className="font-mono text-sm tabular-nums text-foreground">{item.requests}</strong></div><div className="mt-2 h-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-chart-1" style={{ width: `${item.requests / max * 100}%` }}/></div></div>}) : <p className="py-10 text-center text-xs text-muted-foreground">暂无排行数据</p>}</div></article> }

function ActiveUsers({ data }: { data: GatewayUsageReport }) { return <article className="overflow-hidden soft-card"><div className="p-6 pb-4"><SectionTitle icon={UsersRound} title="活跃用户" description="谁在调用，以及实际消耗了多少。"/></div><div className="divide-y divide-border">{data.users.length ? data.users.map((item) => <div key={item.userId} className="flex items-center gap-3 px-6 py-4"><span className="grid size-9 shrink-0 place-items-center rounded-xl bg-muted text-xs font-semibold text-muted-foreground">{item.userName?.slice(0, 1) || '?'}</span><div className="min-w-0 flex-1"><p className="truncate text-xs font-medium text-foreground">{item.userName}</p><p className="mt-1 truncate text-2xs text-muted-foreground">{item.userEmail}</p></div><div className="text-right"><p className="font-mono text-sm font-semibold tabular-nums">{item.requests}</p><p className="mt-1 text-2xs text-muted-foreground">{item.chargedUnits} 单位</p></div></div>) : <p className="px-6 py-12 text-center text-xs text-muted-foreground">暂无活跃用户</p>}</div></article> }

function RecentCalls({ data }: { data: GatewayUsageReport }) { return <article className="overflow-hidden soft-card"><div className="p-6 pb-4"><SectionTitle icon={Clock3} title="最近调用" description="仅记录元数据，不保存参数、正文或密钥。"/></div><div className="max-h-[520px] divide-y divide-border overflow-y-auto">{data.recent.map((item) => <div key={item.id} className="grid grid-cols-1 gap-3 px-6 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"><div className="min-w-0"><div className="flex items-center gap-2"><Outcome value={item.outcome}/><code className="truncate text-2xs text-foreground">{item.method} {item.serviceCode}/{item.apiCode}</code></div><p className="mt-1.5 truncate text-2xs text-muted-foreground">{item.userName} · {formatDate(item.createdAt)}{item.errorCode ? ` · ${item.errorCode}` : ''}</p></div><div className="flex items-center gap-3 text-2xs text-muted-foreground"><span className="font-mono">HTTP {item.responseStatus}</span><span>{item.durationMs} ms</span><span className="text-warning">{item.chargedUsageUnits}/{item.configuredUsageUnits} 单位</span></div></div>)}</div></article> }

function Outcome({ value }: { value: 'success' | 'rejected' | 'upstream_error' }) { const ok = value === 'success'; return <span className={`grid size-6 shrink-0 place-items-center rounded-lg ${ok ? 'bg-success-soft text-success' : value === 'rejected' ? 'bg-warning-soft text-warning' : 'bg-danger-soft text-danger'}`}>{ok ? <CheckCircle2 size={12}/> : <XCircle size={12}/>}</span> }
function SectionTitle({ icon: Icon, title, description, dark = false }: { icon: typeof Activity; title: string; description: string; dark?: boolean }) { return <div className="flex items-start gap-3"><span className={`grid size-9 shrink-0 place-items-center rounded-xl ${dark ? 'bg-foreground/10 text-primary' : 'bg-primary-soft text-primary-soft-foreground'}`}><Icon size={16}/></span><div><h3 className={`text-sm font-semibold ${dark ? 'text-white' : 'text-foreground'}`}>{title}</h3><p className={`mt-1 text-2xs leading-5 ${dark ? 'text-muted-foreground' : 'text-muted-foreground'}`}>{description}</p></div></div> }
function EmptyReport() { return <div className="mt-5 border border-dashed border-border soft-card px-6 py-16 text-center"><BarChart3 size={24} className="mx-auto text-muted-foreground"/><h3 className="mt-4 text-sm font-medium text-foreground/80">还没有 API 调用记录</h3><p className="mx-auto mt-2 max-w-md text-xs leading-5 text-muted-foreground">报表从本次网关观测迁移上线后开始累计。用户通过服务中心测试或使用 API Key 调用后，这里会出现趋势和明细。</p></div> }
function ReportSkeleton() { return <div className="animate-pulse space-y-5"><div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{Array.from({ length: 4 }).map((_, index) => <div key={index} className="h-36 soft-card"/>)}</div><div className="h-72 soft-card"/></div> }
function formatNumber(value?: number) { return new Intl.NumberFormat('zh-CN').format(value ?? 0) }
function formatDate(value: string) { return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium' }).format(new Date(value)) }
