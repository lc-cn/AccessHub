'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Gauge, InfinityIcon, Plus, Users } from 'lucide-react'
import type { AdminData, AdminPlan, DashboardPlan } from './types'
import { BackLink, EditorActions, Empty, Field, FormSkeleton, ListSkeleton, ListToolbar, LoadError, Metric, NoMatches, Notice, Toggle } from './ui'
import { requestJson } from '@/lib/http-client'
import { useWorkspaceRefresh } from './workspace-data'

type PlanForm = { name: string; description: string; rank: string; rateLimit: string; dailyLimit: string; weeklyLimit: string; monthlyLimit: string; isDefault: boolean }
type Props = { plans: DashboardPlan[]; mode: 'list' | 'new' | 'edit'; planId?: string; onChanged: () => Promise<void> }
const emptyForm: PlanForm = { name: '', description: '', rank: '100', rateLimit: '60', dailyLimit: '10000', weeklyLimit: '50000', monthlyLimit: '150000', isDefault: false }
function formFor(plan: AdminPlan): PlanForm { return { name: plan.name, description: plan.description, rank: String(plan.rank), rateLimit: String(plan.rateLimit), dailyLimit: String(plan.dailyLimit ?? -1), weeklyLimit: String(plan.weeklyLimit ?? -1), monthlyLimit: String(plan.monthlyLimit ?? -1), isDefault: plan.isDefault } }

export function SubscriptionPlanManagement({ plans, mode, planId, onChanged }: Props) {
  const router = useRouter()
  const [adminPlans, setAdminPlans] = useState<AdminPlan[]>([])
  const [form, setForm] = useState<PlanForm>(emptyForm)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; text: string } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await requestJson<AdminData>('/api/admin/plans', { cache: 'no-store' })
      setAdminPlans(data.plans)
    } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : '订阅计划读取失败' }) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { void load() }, [load])
  useWorkspaceRefresh(load)
  const selected = useMemo(() => adminPlans.find((plan) => plan.id === planId) ?? null, [adminPlans, planId])
  useEffect(() => {
    if (mode === 'new') setForm(emptyForm)
    if (mode === 'edit' && selected) setForm(formFor(selected))
  }, [mode, selected])

  const baseline = mode === 'new' ? emptyForm : selected ? formFor(selected) : null
  const dirty = Boolean(baseline && JSON.stringify(form) !== JSON.stringify(baseline))
  const visiblePlans = adminPlans.filter((plan) => !query || `${plan.name} ${plan.description}`.toLowerCase().includes(query.toLowerCase()))
  const totalSubscribers = plans.reduce((sum, plan) => sum + plan.subscriberCount, 0)
  const unlimitedPlans = adminPlans.filter((plan) => [plan.rateLimit, plan.dailyLimit, plan.weeklyLimit, plan.monthlyLimit].some((value) => value === -1)).length

  const submit = async () => {
    if (!form.name.trim()) return setNotice({ tone: 'error', text: '请填写订阅计划名称' })
    setSaving(true)
    setNotice(null)
    try {
      const result = await requestJson<{ plan: AdminPlan }>(mode === 'new' ? '/api/admin/plans' : `/api/admin/plans/${encodeURIComponent(planId || '')}`, { method: mode === 'new' ? 'POST' : 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(form) })
      await Promise.all([load(), onChanged()])
      if (mode === 'new') router.replace(`/admin/plans/${result.plan.id}`)
      else { setForm(formFor(result.plan)); setNotice({ tone: 'success', text: '策略已保存' }) }
    } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : '保存失败' }) }
    finally { setSaving(false) }
  }

  if (mode === 'list') return <section>
    <div className="mb-4 grid grid-cols-3 gap-3"><Metric icon={<Users size={15}/>} value={adminPlans.length} label="策略数"/><Metric icon={<Gauge size={15}/>} value={totalSubscribers} label="有效订阅"/><Metric icon={<InfinityIcon size={15}/>} value={unlimitedPlans} label="含无限配额"/></div>
    <ListToolbar query={query} setQuery={setQuery} placeholder="搜索订阅计划或说明"><Link href="/admin/plans/new" className="btn btn-primary"><Plus size={16} aria-hidden/>新建订阅计划</Link></ListToolbar>
    {loading && !adminPlans.length ? <ListSkeleton/> : notice && !adminPlans.length ? <LoadError message={notice.text} onRetry={() => void load()}/> : !adminPlans.length ? <Empty title="还没有订阅计划" detail="第一个计划会自动成为默认计划，所有用户都包含它。"/> : !visiblePlans.length ? <NoMatches query={query} onClear={() => setQuery('')}/> : <div className="space-y-3">{visiblePlans.map((plan) => {
      const subscriberCount = plans.find((item) => item.id === plan.id)?.subscriberCount ?? 0
      return <Link key={plan.id} href={`/admin/plans/${plan.id}`} className="grid w-full grid-cols-[1fr_auto] gap-5 soft-card p-5 text-left transition hover:border-tone active:translate-y-px"><div className="min-w-0"><div className="flex items-center gap-2"><h3 className="truncate font-semibold">{plan.name}</h3><span className="rounded-md bg-muted px-2 py-0.5 font-mono text-2xs text-muted-foreground">Tier {plan.rank}</span>{plan.isDefault && <span className="rounded-md bg-primary-soft px-2 py-0.5 text-2xs font-medium text-primary-soft-foreground">默认</span>}</div><p className="mt-1 truncate text-xs text-muted-foreground">{plan.description || '暂无描述'}</p><div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground"><span className="flex items-center gap-1.5"><Gauge size={13}/>{quotaText(plan.rateLimit)} 次/分钟</span><span>{quotaText(plan.dailyLimit)} / 日</span><span>{quotaText(plan.weeklyLimit)} / 周</span><span>{quotaText(plan.monthlyLimit)} / 月</span></div></div><div className="text-right"><p className="text-2xl font-semibold tabular-nums">{subscriberCount.toLocaleString()}</p><p className="mt-1 text-2xs text-muted-foreground">有效订阅</p></div></Link>
    })}</div>}
  </section>

  if ((loading && !selected) || (mode === 'edit' && !selected && !notice)) return <FormSkeleton/>
  if (mode === 'edit' && !selected) return <EmptyEditor message="这个订阅计划不存在或已被删除"/>
  const subscriberCount = plans.find((plan) => plan.id === planId)?.subscriberCount ?? 0

  return <section className="mx-auto max-w-3xl">
    <BackLink href="/admin/plans">返回订阅计划</BackLink>
    <form onSubmit={(event) => { event.preventDefault(); void submit() }} className="soft-card p-6 sm:p-8">
      <div className="flex items-start justify-between"><div><div className="flex items-center gap-2"><p className="text-xs text-muted-foreground">{mode === 'new' ? '新策略' : '策略详情'}</p></div><h2 className="mt-1 text-2xl font-semibold">{mode === 'new' ? '创建订阅计划' : selected?.name}</h2></div>{mode === 'edit' && <div className="text-right"><p className="text-xl font-semibold tabular-nums">{subscriberCount}</p><p className="text-2xs text-muted-foreground">有效订阅</p></div>}</div>
      <div className="mt-8 space-y-5"><Field label="订阅计划名称"><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} maxLength={80} className="access-input" placeholder="例如：专业用户"/></Field><Field label="说明"><textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} maxLength={240} rows={3} className="access-input resize-none" placeholder="说明适用对象和使用场景"/></Field><Field label="阶梯等级"><input type="number" min="0" value={form.rank} onChange={(event) => setForm({ ...form, rank: event.target.value })} className="access-input tabular-nums" placeholder="数值越大，计划等级越高"/><span className="mt-1.5 block text-2xs text-muted-foreground">用于判断 Upgrade / Downgrade；建议默认计划为 0，其余按 100 递增。</span></Field><div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Field label="每分钟请求"><QuotaInput value={form.rateLimit} onChange={(value) => setForm({ ...form, rateLimit: value })}/></Field><Field label="每日请求"><QuotaInput value={form.dailyLimit} onChange={(value) => setForm({ ...form, dailyLimit: value })}/></Field><Field label="每周请求"><QuotaInput value={form.weeklyLimit} onChange={(value) => setForm({ ...form, weeklyLimit: value })}/></Field><Field label="每月请求"><QuotaInput value={form.monthlyLimit} onChange={(value) => setForm({ ...form, monthlyLimit: value })}/></Field></div><p className="text-2xs text-muted-foreground">填写 -1 表示对应周期无限制。</p><Toggle checked={form.isDefault} disabled={selected?.isDefault} onChange={(isDefault) => setForm({ ...form, isDefault })} title="默认订阅计划" detail="所有用户均包含此计划，并在付费额度耗尽后回落使用"/>{notice && <Notice value={notice}/>}</div>
      <EditorActions dirty={dirty} saving={saving} onReset={() => baseline && setForm(baseline)} label={mode === 'new' ? '创建订阅计划' : '保存订阅计划'}/>
    </form>
  </section>
}

function QuotaInput({ value, onChange }: { value: string; onChange: (value: string) => void }) { return <input type="number" min="-1" value={value} onChange={(event) => onChange(event.target.value)} className="access-input tabular-nums" placeholder="-1 为无限"/> }
function PlanSkeleton() { return <div className="space-y-3">{[1, 2, 3].map((item) => <div key={item} className="h-28 animate-pulse soft-card"/>)}</div> }
function EditorSkeleton() { return <div className="mx-auto h-[620px] max-w-3xl animate-pulse soft-card"/> }
function EmptyEditor({ message }: { message: string }) { return <div className="mx-auto max-w-2xl soft-card p-10 text-center"><p className="text-sm text-muted-foreground">{message}</p><Link href="/admin/plans" className="mt-5 inline-flex text-sm font-medium text-primary">返回订阅计划列表</Link></div> }
function quotaText(value: number | null) { return value == null || value === -1 ? '不限额' : value.toLocaleString() }
