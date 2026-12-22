'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Boxes, CheckCircle2, Coins, PackagePlus } from 'lucide-react'
import type { AdminData, DashboardPlan, Project, Sku } from './types'
import { BackLink, EditorActions, Empty, Field, FormSkeleton, ListSkeleton, ListToolbar, LoadError, Metric, NoMatches, Notice, Toggle } from './ui'
import { requestJson } from '@/lib/http-client'
import { labelPlanNames, planLabel } from '@/lib/plan-tier'
import { useWorkspaceRefresh } from './workspace-data'

type Form = { code: string; name: string; description: string; kind: Sku['kind']; planId: string; credits: string; projectId: string; externalProduct: string; durationValue: string; durationUnit: Sku['durationUnit']; active: boolean }
const emptyForm: Form = { code: '', name: '', description: '', kind: 'credits', planId: '', credits: '1000', projectId: '', externalProduct: '', durationValue: '1', durationUnit: 'month', active: true }
function formFor(sku: Sku, fallbackPlanId = ''): Form { return { code: sku.code, name: sku.name, description: sku.description, kind: sku.kind, planId: sku.planId || fallbackPlanId, credits: String(sku.credits ?? 1000), projectId: sku.projectId ?? '', externalProduct: sku.externalProduct ?? '', durationValue: String(sku.durationValue), durationUnit: sku.durationUnit, active: sku.active } }

export function Skus({ plans, mode, skuId }: { plans: DashboardPlan[]; mode: 'list' | 'new' | 'edit'; skuId?: string }) {
  const router = useRouter()
  const [items, setItems] = useState<Sku[]>([])
  const [form, setForm] = useState<Form>({ ...emptyForm, planId: plans[0]?.id || '' })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const [projects, setProjects] = useState<Project[] | null>(null)
  const load = useCallback(async () => { setLoading(true); try { const data = await requestJson<AdminData>('/api/admin/skus', { cache: 'no-store' }); setItems(labelPlanNames(data.skus ?? [], data.plans)) } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'SKU 目录读取失败' }) } finally { setLoading(false) } }, [])
  useEffect(() => { void load() }, [load])
  useWorkspaceRefresh(load)
  const external = mode !== 'list' && form.kind === 'external'
  useEffect(() => {
    if (!external) return
    requestJson<{ projects: Project[] }>('/api/admin/projects', { cache: 'no-store' }).then((data) => setProjects(data.projects)).catch((error) => setNotice({ tone: 'error', text: error instanceof Error ? error.message : '项目读取失败' }))
  }, [external])
  const selected = useMemo(() => items.find((item) => item.id === skuId) ?? null, [items, skuId])
  useEffect(() => { if (mode === 'new') setForm({ ...emptyForm, planId: plans[0]?.id || '' }); if (mode === 'edit' && selected) setForm(formFor(selected, plans[0]?.id)) }, [mode, plans, selected])
  const baseline = selected ? formFor(selected, plans[0]?.id) : { ...emptyForm, planId: plans[0]?.id || '' }
  const dirty = JSON.stringify(form) !== JSON.stringify(baseline)
  const visible = items.filter((item) => !query || `${item.code} ${item.name} ${item.description}`.toLowerCase().includes(query.toLowerCase()))
  const changeKind = (kind: Form['kind']) => setForm(kind === 'external' ? { ...form, kind, durationUnit: 'month', durationValue: Number(form.durationValue) > 0 ? form.durationValue : '1' } : { ...form, kind })
  const save = async () => {
    setSaving(true); setNotice(null)
    try {
      const result = await requestJson<{ sku: Sku }>(mode === 'new' ? '/api/admin/skus' : `/api/admin/skus/${encodeURIComponent(skuId || '')}`, { method: mode === 'new' ? 'POST' : 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(form) })
      await load()
      if (mode === 'new') router.replace(`/admin/skus/${result.sku.id}`)
      else { setForm(formFor(result.sku, plans[0]?.id)); setNotice({ tone: 'success', text: 'SKU 已保存' }) }
    } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'SKU 保存失败' }) }
    finally { setSaving(false) }
  }
  if (mode !== 'list') {
    if (loading && !selected) return <FormSkeleton/>
    if (mode === 'edit' && !selected) return notice ? <LoadError message={notice.text} onRetry={() => void load()}/> : <Empty title="SKU 不存在" detail="它可能已被删除。" action={<Link href="/admin/skus" className="btn btn-secondary">返回 SKU 目录</Link>}/>
    return <section className="mx-auto max-w-3xl"><BackLink href="/admin/skus">返回 SKU 目录</BackLink><form onSubmit={(event) => { event.preventDefault(); void save() }} className="soft-card p-6 sm:p-8"><div className="flex items-start justify-between"><div><p className="text-xs text-muted-foreground">{mode === 'new' ? '新商品' : '商品详情'}</p><h2 className="mt-1 text-2xl font-semibold">{mode === 'new' ? '创建 AccessHub SKU' : selected?.name}</h2></div>{dirty && <span className="rounded-md bg-warning-soft px-2 py-1 text-2xs text-warning">未保存</span>}</div><div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2"><Field label="SKU 编码"><input className="access-input font-mono uppercase" value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })} placeholder="CREDITS-1000"/></Field><Field label="名称"><input className="access-input" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="1,000 Credits 增量包"/></Field><div className="sm:col-span-2"><Field label="说明"><textarea className="access-input resize-none" rows={3} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })}/></Field></div><Field label="权益类型"><select className="access-input" value={form.kind} onChange={(event) => changeKind(event.target.value as Form['kind'])}><option value="credits">Credits 增量包</option><option value="plan">订阅计划</option><option value="external">项目商品</option></select></Field>{form.kind === 'plan' ? <Field label="订阅计划"><select className="access-input" value={form.planId} onChange={(event) => setForm({ ...form, planId: event.target.value })}>{plans.map((plan) => <option key={plan.id} value={plan.id}>{planLabel(plan.name, plan.projectName)}</option>)}</select></Field> : form.kind === 'external' ? <Field label="负责开通的项目"><select required className="access-input" value={form.projectId} onChange={(event) => setForm({ ...form, projectId: event.target.value })}><option value="" disabled>{projects ? '请选择项目' : '读取中…'}</option>{projects?.map((project) => <option key={project.id} value={project.id}>{project.name} ({project.code}){project.enabled ? '' : ' · 已停用'}</option>)}</select>{projects?.length === 0 && <span className="mt-1.5 block text-2xs text-warning">还没有项目，请先在“项目”页面新增。</span>}</Field> : <Field label="Credits 数量"><input type="number" min="1" className="access-input" value={form.credits} onChange={(event) => setForm({ ...form, credits: event.target.value })}/></Field>}{form.kind === 'external' ? <><Field label="项目商品标识"><input required maxLength={128} pattern="\S+" title="不能包含空格" className="access-input font-mono" value={form.externalProduct} onChange={(event) => setForm({ ...form, externalProduct: event.target.value })} placeholder="pro-monthly"/><span className="mt-1.5 block text-2xs leading-4 text-muted-foreground">填写项目约定的商品标识，项目据此判断开通什么。</span></Field><Field label="时长（整月）"><input type="number" min="1" step="1" required className="access-input" value={form.durationValue} onChange={(event) => setForm({ ...form, durationValue: event.target.value })}/></Field></> : <><Field label="权益时长"><input type="number" min="-1" className="access-input" value={form.durationValue} onChange={(event) => setForm({ ...form, durationValue: event.target.value })}/></Field><Field label="周期单位"><select className="access-input" disabled={form.durationValue === '-1'} value={form.durationUnit} onChange={(event) => setForm({ ...form, durationUnit: event.target.value as Form['durationUnit'] })}><option value="day">天</option><option value="month">月</option><option value="quarter">季</option><option value="year">年</option></select></Field></>}</div><Toggle checked={form.active} onChange={(active) => setForm({ ...form, active })} title="在售" detail="停用后不可用于新映射或发码"/>{notice && <div className="mt-5"><Notice value={notice}/></div>}<EditorActions dirty={dirty} saving={saving} onReset={() => setForm(baseline)} label={mode === 'new' ? '创建 SKU' : '保存 SKU'}/></form></section>
  }
  return <section><div className="mb-4 grid grid-cols-3 gap-3"><Metric icon={<Boxes size={15}/>} label="SKU 总数" value={items.length}/><Metric icon={<CheckCircle2 size={15}/>} label="在售" value={items.filter((item) => item.active).length}/><Metric icon={<Coins size={15}/>} label="增量包" value={items.filter((item) => item.kind === 'credits').length}/></div><ListToolbar query={query} setQuery={setQuery} placeholder="搜索 SKU 编码、名称或说明"><Link href="/admin/skus/new" className="btn btn-primary"><PackagePlus size={16} aria-hidden/>新增 SKU</Link></ListToolbar>{notice && items.length > 0 && <div className="mb-4"><Notice value={notice}/></div>}{loading && !items.length ? <ListSkeleton/> : notice && !items.length ? <LoadError message={notice.text} onRetry={() => void load()}/> : !items.length ? <Empty title="还没有 SKU" detail="SKU 定义可售的计划或 Credits，创建后才能映射商品和生成兑换码。"/> : !visible.length ? <NoMatches query={query} onClear={() => setQuery('')}/> : <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">{visible.map((item) => <Link key={item.id} href={`/admin/skus/${item.id}`} className="soft-card p-5 transition hover:border-tone"><div className="flex items-start justify-between"><div><code className="text-2xs text-primary">{item.code}</code><h3 className="mt-1 font-medium">{item.name}</h3></div><span className={`rounded-md px-2 py-1 text-2xs ${item.active ? 'bg-success-soft text-success' : 'bg-muted text-muted-foreground'}`}>{item.active ? '在售' : '停用'}</span></div><p className="mt-2 text-xs text-muted-foreground">{item.description || '暂无说明'}</p><p className="mt-4 text-xs text-foreground/80">{item.kind === 'credits' ? `${item.credits?.toLocaleString()} Credits` : item.kind === 'external' ? `${item.projectName ?? '项目'} · ${item.externalProduct}` : item.planName} · {durationText(item)}</p></Link>)}</div>}</section>
}

function durationText(sku: Sku) { return sku.durationValue === -1 ? '永久' : `${sku.durationValue} ${sku.durationUnit === 'day' ? '天' : sku.durationUnit === 'month' ? '月' : sku.durationUnit === 'quarter' ? '季' : '年'}` }