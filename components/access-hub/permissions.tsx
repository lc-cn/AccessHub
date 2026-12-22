'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronRight, KeyRound, Plus, ShieldCheck } from 'lucide-react'
import { BackLink, EditorActions, Empty, Field, FormSkeleton, ListSkeleton, ListToolbar, LoadError, Metric, NoMatches, Notice } from './ui'
import { requestJson } from '@/lib/http-client'
import { planLabel } from '@/lib/plan-tier'
import type { AdminData, AdminPlan, Permission } from './types'
import { useWorkspaceRefresh } from './workspace-data'

type Mode = 'list' | 'new' | 'edit'
type PermissionForm = { code: string; name: string; description: string; planIds: string[] }
const emptyForm: PermissionForm = { code: '', name: '', description: '', planIds: [] }
const formFor = (permission: Permission): PermissionForm => ({ code: permission.code, name: permission.name, description: permission.description, planIds: permission.planIds })

export function Permissions({ mode, permissionId }: { mode: Mode; permissionId?: string }) {
  const router = useRouter()
  const [items, setItems] = useState<Permission[]>([])
  const [plans, setPlans] = useState<AdminPlan[]>([])
  const [form, setForm] = useState<PermissionForm>(emptyForm)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const selected = useMemo(() => items.find((item) => item.id === permissionId) ?? null, [items, permissionId])
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await requestJson<AdminData>('/api/admin/permissions', { cache: 'no-store' })
      setItems(data.permissions ?? []); setPlans(data.plans ?? []); setNotice(null)
    } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : '权限目录读取失败' }) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  useWorkspaceRefresh(load)
  useEffect(() => { if (mode === 'new') setForm(emptyForm); if (mode === 'edit' && selected) setForm(formFor(selected)) }, [mode, selected])

  const baseline = selected ? formFor(selected) : emptyForm
  const dirty = JSON.stringify(form) !== JSON.stringify(baseline)
  const save = async () => {
    setSaving(true); setNotice(null)
    try {
      const result = await requestJson<{ permission: Permission }>(mode === 'new' ? '/api/admin/permissions' : `/api/admin/permissions/${encodeURIComponent(permissionId || '')}`, { method: mode === 'new' ? 'POST' : 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(form) })
      await load()
      if (mode === 'new') router.replace(`/admin/permissions/${result.permission.id}`)
      else { setForm(formFor(result.permission)); setNotice({ tone: 'success', text: '权限及计划授权已保存' }) }
    } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : '权限保存失败' }) }
    finally { setSaving(false) }
  }

  if (mode === 'list') {
    const visible = items.filter((item) => !query || `${item.code} ${item.name} ${item.description}`.toLowerCase().includes(query.toLowerCase()))
    return <section><div className="mb-4 grid grid-cols-3 gap-3"><Metric label="权限" value={items.length}/><Metric label="已授权计划" value={new Set(items.flatMap((item) => item.planIds)).size}/><Metric label="受保护服务" value={items.reduce((sum, item) => sum + item.serviceCount, 0)}/></div><ListToolbar query={query} setQuery={setQuery} placeholder="搜索权限编码、名称或说明"><Link href="/admin/permissions/new" className="btn btn-primary"><Plus size={16} aria-hidden/>新增权限</Link></ListToolbar>{loading && !items.length ? <ListSkeleton/> : notice && !items.length ? <LoadError message={notice.text} onRetry={() => void load()}/> : !items.length ? <Empty title="还没有权限" detail="创建权限后，把它授予订阅计划，再在服务上声明需要哪项权限。"/> : !visible.length ? <NoMatches query={query} onClear={() => setQuery('')}/> : <div className="space-y-3">{visible.map((item) => <Link key={item.id} href={`/admin/permissions/${item.id}`} className="grid grid-cols-1 gap-3 soft-card p-5 transition hover:border-tone sm:grid-cols-[auto_1fr_auto] sm:items-center"><span className="grid size-10 place-items-center rounded-xl bg-tone-soft text-tone"><ShieldCheck size={18}/></span><span className="min-w-0"><strong className="block text-sm font-medium">{item.name}</strong><code className="mt-1 block text-2xs text-primary">{item.code}</code><span className="mt-2 block truncate text-xs text-muted-foreground">{item.description || '暂无说明'}</span></span><span className="flex items-center gap-4 text-xs text-muted-foreground"><span>{item.planIds.length} 个计划</span><span>{item.serviceCount} 个服务</span><ChevronRight size={15}/></span></Link>)}</div>}</section>
  }
  if (loading && !selected) return <FormSkeleton/>
  if (mode === 'edit' && !selected) return notice ? <LoadError message={notice.text} onRetry={() => void load()}/> : <Empty title="权限不存在" detail="它可能已被删除。" action={<Link href="/admin/permissions" className="btn btn-secondary">返回权限列表</Link>}/>
  const togglePlan = (planId: string) => setForm({ ...form, planIds: form.planIds.includes(planId) ? form.planIds.filter((id) => id !== planId) : [...form.planIds, planId] })
  return <div className="mx-auto max-w-4xl"><BackLink href="/admin/permissions">返回权限列表</BackLink><form onSubmit={(event) => { event.preventDefault(); void save() }} className="soft-card p-6 sm:p-8"><div><p className="text-xs text-muted-foreground">{mode === 'new' ? '新权限' : '权限定义'}</p><h2 className="mt-1 text-2xl font-semibold">{mode === 'new' ? '定义一项能力' : selected?.name}</h2></div><div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2"><Field label="权限编码" hint="稳定机器标识；建议使用 resource.action 形式"><input className="access-input font-mono lowercase" value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toLowerCase() })} placeholder="service.qsign.invoke"/></Field><Field label="权限名称"><input className="access-input" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="调用 QQSign"/></Field><div className="sm:col-span-2"><Field label="说明"><textarea rows={3} className="access-input resize-none" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="说明该权限允许用户做什么"/></Field></div></div><section className="mt-7 rounded-2xl border border-border p-5"><div className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-xl bg-tone-soft text-tone"><KeyRound size={16}/></span><div><h3 className="text-sm font-medium">订阅计划授权</h3><p className="mt-0.5 text-xs text-muted-foreground">用户获得任一已选计划时拥有此权限；默认计划权限对所有用户生效。</p></div></div><div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">{plans.map((plan) => <label key={plan.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 ${form.planIds.includes(plan.id) ? 'border-primary/40 bg-primary-soft' : 'border-border'}`}><input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={form.planIds.includes(plan.id)} onChange={() => togglePlan(plan.id)}/><span><strong className="block text-sm font-medium">{planLabel(plan.name, plan.projectName)}{plan.isDefault && <span className="ml-2 text-2xs text-primary">默认</span>}</strong><span className="mt-1 block text-2xs text-muted-foreground">Tier {plan.rank}</span></span></label>)}</div></section>{notice && <div className="mt-5"><Notice value={notice}/></div>}<EditorActions dirty={dirty} saving={saving} onReset={() => setForm(baseline)} label={mode === 'new' ? '创建权限' : '保存权限'}/></form></div>
}
