'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Copy, Download, KeyRound, Plus, Sparkles, TicketCheck } from 'lucide-react'
import type { AdminData, RedeemCode, Sku } from './types'
import { BackLink, Empty, Field, ListSkeleton, LoadError, NoMatches, Notice, SearchField } from './ui'
import { HttpError, requestJson } from '@/lib/http-client'
import { labelPlanNames } from '@/lib/plan-tier'
import { useWorkspaceRefresh } from './workspace-data'

type StatusFilter = '全部' | '可使用' | '已核销' | '已过期'
type RedeemNotice = { tone: 'error' | 'success'; text: string; needsProfileHub?: boolean }
type RedeemResult = { kind: 'credits'; credits: number } | { kind: 'plan'; plan?: string } | { kind: 'external'; project: string; months: number }
type Props = { authenticated: boolean; isAdmin: boolean; skus: Sku[]; onChanged: () => Promise<void>; onSignIn: () => Promise<void>; mode: 'redeem' | 'list' | 'new' }

export function RedeemCodes({ authenticated, isAdmin, skus, onChanged, onSignIn, mode }: Props) {
  const [code, setCode] = useState('')
  const [redeeming, setRedeeming] = useState(false)
  const [redeemNotice, setRedeemNotice] = useState<RedeemNotice | null>(null)
  const [adminData, setAdminData] = useState<AdminData | null>(null)
  const [adminError, setAdminError] = useState('')
  const [adminLoading, setAdminLoading] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [generated, setGenerated] = useState<string[]>([])
  const [generator, setGenerator] = useState({ skuId: skus[0]?.id || '', count: '10' })
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<StatusFilter>('全部')
  const [copied, setCopied] = useState('')

  useEffect(() => {
    if (mode !== 'redeem') return
    const pendingCode = sessionStorage.getItem('accesshub:pending-redeem-code')
    if (!pendingCode) return
    setCode(pendingCode)
    sessionStorage.removeItem('accesshub:pending-redeem-code')
  }, [mode])

  const loadAdmin = useCallback(async () => {
    if (!isAdmin || mode === 'redeem') return
    setAdminLoading(true)
    try {
      const data = await requestJson<AdminData>('/api/admin/redeem-codes', { cache: 'no-store' })
      setAdminData({ ...data, codes: labelPlanNames(data.codes, data.plans) })
      setGenerator((current) => ({ ...current, skuId: current.skuId || data.skus.find((sku) => sku.active)?.id || '' }))
      setAdminError('')
    } catch (error) { setAdminError(error instanceof Error ? error.message : '兑换码台账读取失败，请稍后重试') }
    finally { setAdminLoading(false) }
  }, [isAdmin, mode])

  useEffect(() => { void loadAdmin() }, [loadAdmin])
  useWorkspaceRefresh(loadAdmin)

  const redeem = async () => {
    if (!authenticated) return onSignIn()
    if (!code.trim()) return setRedeemNotice({ tone: 'error', text: '请输入兑换码' })
    setRedeeming(true); setRedeemNotice(null)
    try {
      const result = await requestJson<RedeemResult>('/api/redeem', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })
      setRedeemNotice({ tone: 'success', text: redeemedText(result) })
      setCode(''); await onChanged()
    } catch (error) { setRedeemNotice({ tone: 'error', text: error instanceof Error ? error.message : '核销失败，请检查兑换码', needsProfileHub: error instanceof HttpError && error.code === 'profilehub_not_linked' }) }
    finally { setRedeeming(false) }
  }

  const generate = async () => {
    if (!generator.skuId) return setAdminError('请先选择 SKU')
    setGenerating(true); setGenerated([])
    try {
      const result = await requestJson<{ codes: string[] }>('/api/admin/redeem-codes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(generator) })
      setGenerated(result.codes); setAdminError(''); await Promise.all([loadAdmin(), onChanged()])
    } catch (error) { setAdminError(error instanceof Error ? error.message : '生成失败，请检查配置') }
    finally { setGenerating(false) }
  }

  const statusOf = (item: RedeemCode): Exclude<StatusFilter, '全部'> => item.redeemedAt ? '已核销' : item.expiresAt && new Date(item.expiresAt) < new Date() ? '已过期' : '可使用'
  const visibleCodes = useMemo(() => (adminData?.codes ?? []).filter((item) => {
    const matchesText = !query || item.code.toLowerCase().includes(query.toLowerCase()) || (item.kind === 'external' ? '项目商品' : item.planName || 'credits 增量包').toLowerCase().includes(query.toLowerCase())
    return matchesText && (filter === '全部' || statusOf(item) === filter)
  }), [adminData, filter, query])
  const counts = useMemo(() => ({ total: adminData?.codes.length ?? 0, available: adminData?.codes.filter((item) => statusOf(item) === '可使用').length ?? 0, redeemed: adminData?.codes.filter((item) => statusOf(item) === '已核销').length ?? 0 }), [adminData])
  const activeSkus = (adminData?.skus ?? skus).filter((sku) => sku.active)
  const copy = async (value: string, key = value) => { await navigator.clipboard?.writeText(value); setCopied(key); setTimeout(() => setCopied(''), 1500) }
  const downloadGenerated = () => { const blob = new Blob([`${generated.join('\n')}\n`], { type: 'text/plain;charset=utf-8' }); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `accesshub-codes-${new Date().toISOString().slice(0, 10)}.txt`; document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url) }

  if (mode === 'redeem') return <RedeemPanel authenticated={authenticated} code={code} setCode={setCode} redeeming={redeeming} notice={redeemNotice} redeem={redeem}/>
  if (mode === 'new') return <div className="mx-auto max-w-2xl"><BackLink href="/admin/redeem-codes">返回兑换码列表</BackLink><section className="soft-card p-6 sm:p-8"><div className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-tone-soft text-tone"><Sparkles size={18}/></span><div><h2 className="text-lg font-semibold">配置兑换码批次</h2><p className="mt-1 text-xs text-muted-foreground">生成后可复制或下载，已签发的兑换码不可修改。</p></div></div><div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2"><div className="sm:col-span-2"><Field label="AccessHub SKU"><select value={generator.skuId} onChange={(event) => setGenerator({ ...generator, skuId: event.target.value })} className="access-input">{activeSkus.map((sku) => <option key={sku.id} value={sku.id}>{sku.code} · {sku.name}</option>)}</select></Field></div><Field label="生成数量"><input type="number" min="1" max="1000" value={generator.count} onChange={(event) => setGenerator({ ...generator, count: event.target.value })} className="access-input tabular-nums"/></Field></div><p className="mt-4 text-2xs leading-5 text-muted-foreground">兑换码的权益类型、数量与有效期统一由 SKU 定义。</p>{adminError && <div className="mt-4"><Notice value={{ tone: 'error', text: adminError }}/></div>}<div className="mt-6 flex justify-end"><button onClick={() => void generate()} disabled={generating || !generator.skuId} className="btn btn-primary max-sm:w-full">{generating ? '生成中…' : '生成兑换码'}</button></div>{generated.length > 0 && <div className="mt-6 rounded-2xl bg-muted/60 p-5"><div className="flex items-center justify-between gap-3"><p className="text-sm font-medium text-foreground">本次生成 {generated.length} 个</p><div className="flex items-center gap-3"><button onClick={downloadGenerated} className="flex items-center gap-1 text-xs text-muted-foreground"><Download size={13}/>下载</button><button onClick={() => void copy(generated.join('\n'), 'batch')} className="flex items-center gap-1 text-xs text-primary">{copied === 'batch' ? <Check size={13}/> : <Copy size={13}/>}复制全部</button></div></div><div className="mt-4 max-h-48 space-y-2 overflow-y-auto">{generated.map((item) => <code key={item} className="block rounded-lg bg-card px-3 py-2 text-xs text-foreground/80">{item}</code>)}</div></div>}</section></div>

  return <section className="soft-card"><div className="flex flex-col gap-4 border-b border-border p-5 sm:flex-row sm:items-center sm:justify-between"><div className="flex gap-6"><MiniMetric value={counts.total} label="总计"/><MiniMetric value={counts.available} label="可使用"/><MiniMetric value={counts.redeemed} label="已核销"/></div><Link href="/admin/redeem-codes/new" className="btn btn-primary"><Plus size={16} aria-hidden/>生成兑换码</Link></div><div className="flex flex-col gap-3 border-b border-border p-5 sm:flex-row sm:items-center sm:justify-between"><div className="flex gap-1 overflow-x-auto">{(['全部', '可使用', '已核销', '已过期'] as StatusFilter[]).map((item) => <button key={item} type="button" aria-pressed={filter === item} onClick={() => setFilter(item)} className={`min-h-9 shrink-0 rounded-lg px-3 text-xs transition ${filter === item ? 'bg-tone-soft font-medium text-tone' : 'text-muted-foreground hover:bg-muted'}`}>{item}</button>)}</div><div className="sm:w-72"><SearchField value={query} onChange={setQuery} placeholder="搜索兑换码或订阅计划"/></div></div>{adminError && adminData && <div className="m-5"><Notice value={{ tone: 'error', text: adminError }}/></div>}<div>{!adminData ? <div className="p-5">{adminError && !adminLoading ? <LoadError message={adminError} onRetry={() => void loadAdmin()}/> : <ListSkeleton/>}</div> : !counts.total ? <div className="p-5"><Empty title="还没有兑换码" detail="选择 SKU 后可以批量生成，爱发电订单也会自动签发。"/></div> : !visibleCodes.length ? <div className="p-5"><NoMatches query={query} onClear={() => { setQuery(''); setFilter('全部') }}/></div> : <table className="stack-table w-full text-left"><thead><tr className="border-b border-border text-2xs font-medium text-muted-foreground"><th className="px-5 py-3">兑换码</th><th className="px-4 py-3">权益类型</th><th className="px-4 py-3">周期</th><th className="px-4 py-3">状态</th><th className="px-5 py-3 text-right">创建时间</th></tr></thead><tbody>{visibleCodes.map((item) => { const status = statusOf(item); return <tr key={item.id} className="border-b border-border text-sm last:border-0 md:hover:bg-muted/50"><td className="md:px-5 md:py-3.5"><button onClick={() => void copy(item.code)} className="flex items-center gap-2 font-mono text-foreground hover:text-primary">{item.code}{copied === item.code ? <Check size={12}/> : <Copy size={12} className="text-muted-foreground"/>}</button></td><td data-label="权益类型" className="md:px-4 md:py-3.5 text-foreground/80">{item.kind === 'credits' ? `${item.credits?.toLocaleString()} credits` : item.kind === 'external' ? '项目商品' : item.planName}</td><td data-label="周期" className="md:px-4 md:py-3.5 text-muted-foreground">{durationText(item.durationValue, item.durationUnit)}</td><td data-label="状态" className="md:px-4 md:py-3.5"><StatusBadge status={status}/></td><td data-label="创建时间" className="md:px-5 md:py-3.5 text-right text-muted-foreground">{new Intl.DateTimeFormat('zh-CN').format(new Date(item.createdAt))}</td></tr>})}</tbody></table>}</div></section>
}

function RedeemPanel({ authenticated, code, setCode, redeeming, notice, redeem }: { authenticated: boolean; code: string; setCode: (code: string) => void; redeeming: boolean; notice: RedeemNotice | null; redeem: () => Promise<void> }) { return <section className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(340px,.9fr)]"><article className="relative overflow-hidden dark deep-card p-7 text-white"><div className="absolute -right-12 -top-16 size-52 rounded-full bg-primary/30 blur-3xl"/><div className="relative"><span className="grid size-10 place-items-center rounded-xl bg-foreground/10"><TicketCheck size={19}/></span><p className="mt-8 text-xs font-medium text-muted-foreground">核销兑换码</p><h2 className="mt-2 max-w-lg text-2xl font-semibold tracking-tight">为当前账户添加访问权益</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">每个兑换码只能核销一次。权益期限从成功核销这一刻开始计算。</p><div className="mt-7 flex flex-col gap-2 sm:flex-row"><input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} onKeyDown={(event) => { if (event.key === 'Enter') void redeem() }} disabled={!authenticated || redeeming} aria-label="兑换码" autoCapitalize="characters" autoComplete="off" spellCheck={false} className="access-input min-h-12 min-w-0 font-mono sm:flex-1" placeholder={authenticated ? 'AFD-XXXXXXXX-XXXXXXXX' : '登录后输入兑换码'}/><button onClick={() => void redeem()} disabled={redeeming} className="btn btn-primary min-h-12 px-5">{!authenticated ? '使用 GitHub 登录' : redeeming ? '核销中…' : '立即核销'}</button></div>{notice && <div className="mt-3"><Notice value={notice}/>{notice.needsProfileHub && <Link href="/account/connections" onClick={() => sessionStorage.setItem('accesshub:pending-redeem-code', code)} className="mt-2 inline-flex min-h-8 items-center text-sm font-medium text-white underline underline-offset-4">前往绑定</Link>}</div>}</div></article><article className="soft-card p-6"><div className="flex items-start justify-between"><div><p className="text-xs font-medium text-tone">获取方式</p><h3 className="mt-1 text-lg font-semibold">如何从爱发电获取兑换码</h3></div><KeyRound size={19} className="text-muted-foreground"/></div><ol className="mt-6 space-y-5">{[['01', '在概览选择权益', '点击对应 Plan 的“立即购买此权益”，直接进入爱发电结算。'], ['02', '支付后查看爱发电私信', '订单确认有效后，系统会把专属兑换码发送到你的爱发电私信。'], ['03', '返回这里完成核销', '登录 AccessHub 并输入兑换码，权益期限从核销成功时开始。']].map(([index, title, detail]) => <li key={index} className="grid grid-cols-[32px_1fr] gap-3"><span className="font-mono text-xs text-muted-foreground">{index}</span><span><strong className="block text-sm font-medium">{title}</strong><span className="mt-1 block text-xs leading-5 text-muted-foreground">{detail}</span></span></li>)}</ol><a href="https://afdian.com/message" target="_blank" rel="noreferrer" className="mt-6 inline-flex text-xs font-medium text-primary">打开爱发电私信 →</a></article></section> }
function MiniMetric({ value, label }: { value: number; label: string }) { return <div><p className="text-lg font-semibold tabular-nums">{value}</p><p className="text-2xs text-muted-foreground">{label}</p></div> }
function StatusBadge({ status }: { status: Exclude<StatusFilter, '全部'> }) { return <span className={`inline-flex rounded-md px-2 py-1 text-2xs font-medium ${status === '可使用' ? 'bg-success-soft text-success' : status === '已核销' ? 'bg-muted text-muted-foreground' : 'bg-warning-soft text-warning'}`}>{status}</span> }
function redeemedText(result: RedeemResult) {
  if (result.kind === 'credits') return `已增加 ${Number(result.credits).toLocaleString()} credits`
  if (result.kind === 'external') return `已兑换，「${result.project}」将为你开通 ${result.months} 个月`
  return `已加入「${result.plan}」，权益立即生效`
}
function durationText(value: number, unit: RedeemCode['durationUnit']) { return value === -1 ? '永久' : `${value} ${unit === 'day' ? '天' : unit === 'month' ? '月' : unit === 'quarter' ? '季' : '年'}` }
