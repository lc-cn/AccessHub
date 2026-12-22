'use client'

import { useState } from 'react'
import type { FormEvent } from 'react'
import { ListChecks, Plus, Trash2 } from 'lucide-react'
import type { AdminPlan, PlanBonus } from '@/components/access-hub/types'
import { Field, Notice, Toggle } from '@/components/access-hub/ui'
import type { NoticeValue } from '@/components/access-hub/ui'
import { planLabel } from '@/lib/plan-tier'
import type { Catalog } from './catalog'
import { PickerDialog } from './dialogs'
import { formatDuration, formatNumber, formatQuota } from './format'
import { messageOf, sendJson, useApi, useCardForm, useListState, useOpen, useUnsavedWarning } from './hooks'
import type { CardForm } from './hooks'
import { Card, DetailColumns, DetailFallback, DetailSkeleton, Facts, Figures, FormCard, PageHeader, RelatedList, Tabs } from './page'
import { SubscriptionList } from './plans'
import { Badge, enabledStatus, StatusBadge } from './status'

export type PlanTab = 'overview' | 'benefits' | 'subscriptions' | 'settings'
type Plan = Catalog['plans'][number]
type BonusForm = { withPlanId: string; percent: string }
type PlanForm = { projectId: string; name: string; description: string; rank: string; rateLimit: string; dailyLimit: string; weeklyLimit: string; monthlyLimit: string; isDefault: boolean; bonuses: BonusForm[] }
const parent = { label: '订阅计划', href: '/admin/plans' }
const maxBonuses = 20

// The server returns the rules in no fixed order.
const bonusesFor = (bonuses: PlanBonus[]): BonusForm[] => bonuses.map((bonus) => ({ withPlanId: bonus.withPlanId, percent: String(bonus.percent) })).sort((a, b) => a.withPlanId < b.withPlanId ? -1 : 1)
const formFor = (plan: AdminPlan): PlanForm => ({ projectId: plan.projectId ?? '', name: plan.name, description: plan.description, rank: String(plan.rank), rateLimit: String(plan.rateLimit), dailyLimit: String(plan.dailyLimit ?? -1), weeklyLimit: String(plan.weeklyLimit ?? -1), monthlyLimit: String(plan.monthlyLimit ?? -1), isDefault: plan.isDefault, bonuses: bonusesFor(plan.bonuses) })
const payloadFor = (form: PlanForm) => ({ ...form, bonuses: form.bonuses.map((bonus) => ({ withPlanId: bonus.withPlanId, percent: Number(bonus.percent) })) })

export function PlanDetail({ id, tab }: { id: string; tab: PlanTab }) {
  const state = useApi<Catalog>('/api/admin/plans')
  const plan = state.data?.plans.find((item) => item.id === id)
  if (!state.data || !plan) return <DetailFallback state={state} name="计划" parent={parent}/>
  const base = `/admin/plans/${encodeURIComponent(id)}`
  const benefits = state.data.permissions.filter((item) => item.planIds.includes(id))
  const tabs: Array<[PlanTab, string, string]> = [['overview', '概览', base], ['benefits', 'API 权益', `${base}/benefits`], ['subscriptions', '订阅记录', `${base}/subscriptions`], ['settings', '设置', `${base}/settings`]]
  return <>
    <PageHeader title={plan.name} parent={parent} description={plan.description} status={plan.isDefault && <Badge tone="info">默认计划</Badge>}/>
    <Tabs label={plan.name} items={tabs.map(([key, label, href]) => ({ label, href, current: key === tab }))}/>
    {tab === 'overview' && <PlanOverview plan={plan} catalog={state.data}/>}
    {tab === 'benefits' && <PlanBenefits plan={plan} catalog={state.data} chosen={benefits.map((item) => item.id)} onSaved={state.reload}/>}
    {tab === 'subscriptions' && <PlanSubscriptions id={id} base={base}/>}
    {tab === 'settings' && <PlanSettings key={id} plan={plan} catalog={state.data} onSaved={state.reload}/>}
  </>
}

function PlanSubscriptions({ id, base }: { id: string; base: string }) {
  return <SubscriptionList list={useListState(`${base}/subscriptions`)} planId={id}/>
}

function PlanOverview({ plan, catalog }: { plan: Plan; catalog: Catalog }) {
  const benefits = catalog.permissions.filter((item) => item.planIds.includes(plan.id))
  const skus = catalog.skus.filter((sku) => sku.planId === plan.id)
  const services = catalog.services.filter((service) => service.requiredPermissionId && benefits.some((item) => item.id === service.requiredPermissionId))
  return <DetailColumns aside={<>
    <Card title="概要"><Facts items={[['适用范围', plan.projectName ?? '全部项目'], ['等级', plan.rank], ['使用人数', formatNumber(plan.subscriberCount)], ['额度加成', plan.bonuses.length ? `${plan.bonuses.length} 条规则` : '没有']]}/></Card>
    <Card title="在售商品"><RelatedList empty="还没有商品出售这个计划。" items={skus.map((sku) => ({ key: sku.id, label: sku.name, detail: `${sku.code}，${formatDuration(sku.durationValue, sku.durationUnit)}`, href: `/admin/skus/${encodeURIComponent(sku.id)}`, aside: <StatusBadge of={{ true: { label: '在售', tone: 'success' }, false: { label: '停售', tone: 'neutral' } }} value={String(sku.active)}/> }))}/></Card>
  </>}>
    <Figures items={[
      { label: '每分钟', value: formatQuota(plan.rateLimit), detail: '次请求' }, { label: '每日', value: formatQuota(plan.dailyLimit), detail: '次请求' },
      { label: '每周', value: formatQuota(plan.weeklyLimit), detail: '次请求' }, { label: '每月', value: formatQuota(plan.monthlyLimit), detail: '次请求' },
    ]}/>
    <Card title="包含的 API 权益" description="用户使用这个计划时获得的权益。"><RelatedList empty="没有包含 API 权益。用户只能调用不需要权益的服务。" items={benefits.map((item) => ({ key: item.id, label: item.name, detail: item.code, href: `/admin/permissions/${encodeURIComponent(item.id)}` }))}/></Card>
    <Card title="因此可以调用的服务"><RelatedList empty="没有服务需要这些权益。" items={services.map((service) => ({ key: service.id, label: service.name, detail: `需要 ${service.requiredPermissionName}`, href: `/admin/services/${encodeURIComponent(service.id)}`, aside: <StatusBadge of={enabledStatus} value={String(service.enabled)}/> }))}/></Card>
    {plan.bonuses.length > 0 && <Card title="额度加成" description="用户同时订阅下面的计划时，这个计划的每日、每周和每月次数会提高。"><RelatedList empty="" items={plan.bonuses.map((bonus) => { const other = catalog.plans.find((item) => item.id === bonus.withPlanId); return { key: bonus.withPlanId, label: other ? planLabel(other.name, other.projectName) : '已删除的计划', href: other && `/admin/plans/${encodeURIComponent(other.id)}`, aside: <span className="text-sm tabular-nums">+{bonus.percent}%</span> } })}/></Card>}
  </DetailColumns>
}

function PlanBenefits({ plan, catalog, chosen, onSaved }: { plan: Plan; catalog: Catalog; chosen: string[]; onSaved: () => Promise<void> }) {
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const save = async (permissionIds: string[]) => {
    await sendJson(`/api/admin/plans/${encodeURIComponent(plan.id)}/benefits`, 'PUT', { permissionIds })
    setNotice({ tone: 'success', text: '包含的 API 权益已更新，对使用这个计划的用户立即生效。' }); await onSaved()
  }
  return <div className="max-w-3xl space-y-4">
    {notice && <Notice value={notice}/>}
    <Card title="包含的 API 权益" description="决定这个计划的用户能调用哪些服务。改动立即生效。" action={<PickerDialog title="选择 API 权益" description={`选择“${plan.name}”包含的权益。`} searchLabel="搜索名称或编码" submitLabel="保存" chosen={chosen} choices={catalog.permissions.map((item) => ({ id: item.id, label: item.name, detail: item.code }))} onSave={save} trigger={<button type="button" disabled={!catalog.permissions.length} className="btn btn-primary"><ListChecks size={16} aria-hidden/>选择权益</button>}/>}>
      <RelatedList empty={catalog.permissions.length ? '还没有选择。点“选择权益”添加。' : '还没有 API 权益，请先到“订阅计划”的“API 权益”标签页新建。'} items={catalog.permissions.filter((item) => chosen.includes(item.id)).map((item) => ({ key: item.id, label: item.name, detail: item.description || item.code, href: `/admin/permissions/${encodeURIComponent(item.id)}`, aside: <span className="shrink-0 text-xs text-muted-foreground">{item.serviceCount} 个服务需要</span> }))}/>
    </Card>
  </div>
}

function PlanSettings({ plan, catalog, onSaved }: { plan: Plan; catalog: Catalog; onSaved: () => Promise<void> }) {
  const saved = formFor(plan)
  const save = async (value: Partial<PlanForm>) => { await sendJson(`/api/admin/plans/${encodeURIComponent(plan.id)}`, 'PATCH', payloadFor({ ...saved, ...value })); await onSaved() }
  const basics = useCardForm({ name: saved.name, description: saved.description, rank: saved.rank, isDefault: saved.isDefault }, save)
  const quota = useCardForm({ rateLimit: saved.rateLimit, dailyLimit: saved.dailyLimit, weeklyLimit: saved.weeklyLimit, monthlyLimit: saved.monthlyLimit }, save)
  const bonuses = useCardForm({ bonuses: saved.bonuses }, save)
  return <div className="space-y-6">
    <FormCard title="基本信息" form={basics}><div><p className="mb-1 text-sm font-medium">适用范围</p><p className="text-sm">{plan.projectName ? `只用于“${plan.projectName}”` : '全部项目共用'}</p><p className="mt-1 text-xs text-muted-foreground">创建后不能更改。需要其他范围时，请新建计划。</p></div><BasicFields form={basics.value} edit={basics.edit} projectId={saved.projectId} lockedDefault={plan.isDefault}/></FormCard>
    <FormCard title="调用次数" description="填 -1 表示不限。" form={quota}><QuotaFields form={quota.value} edit={quota.edit}/></FormCard>
    <FormCard title="额度加成" description="用户同时订阅所选计划时，这个计划的每日、每周和每月次数按比例提高。符合多条时取最高的一条，每分钟次数不变。" form={bonuses}><BonusFields form={bonuses} plans={catalog.plans.filter((item) => item.id !== plan.id)} isDefault={plan.isDefault}/></FormCard>
  </div>
}

type Basics = Pick<PlanForm, 'name' | 'description' | 'rank' | 'isDefault'>
function BasicFields({ form, edit, projectId, lockedDefault = false }: { form: Basics; edit: (patch: Partial<Basics>) => void; projectId: string; lockedDefault?: boolean }) {
  return <>
    <Field label="名称"><input required maxLength={80} value={form.name} onChange={(event) => edit({ name: event.target.value })} className="access-input" placeholder="专业版"/></Field>
    <Field label="说明（可选）"><textarea maxLength={240} rows={2} value={form.description} onChange={(event) => edit({ description: event.target.value })} className="access-input resize-none"/></Field>
    <Field label="等级" hint="数字越大等级越高，用来判断升级和降级。默认计划建议为 0，其他每级加 100。"><input type="number" min="0" required value={form.rank} onChange={(event) => edit({ rank: event.target.value })} className="access-input tabular-nums"/></Field>
    <Toggle checked={form.isDefault} disabled={lockedDefault} onChange={(isDefault) => edit({ isDefault })} title="设为默认计划" detail={lockedDefault ? '要更换默认计划，请打开另一个计划，把它设为默认。' : projectId ? '所有用户调用这个项目的服务时都可以使用，付费次数用完后也会改用它。' : '所有用户都可以使用，付费次数用完后也会改用它。'}/>
  </>
}

type Quota = Pick<PlanForm, 'rateLimit' | 'dailyLimit' | 'weeklyLimit' | 'monthlyLimit'>
const quotaFields: Array<[keyof Quota, string]> = [['rateLimit', '每分钟次数'], ['dailyLimit', '每日次数'], ['weeklyLimit', '每周次数'], ['monthlyLimit', '每月次数']]
function QuotaFields({ form, edit }: { form: Quota; edit: (patch: Partial<Quota>) => void }) {
  return <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">{quotaFields.map(([key, label]) => <Field key={key} label={label}><input type="number" min="-1" required value={form[key]} onChange={(event) => edit({ [key]: event.target.value })} className="access-input tabular-nums"/></Field>)}</div>
}

function BonusFields({ form, plans, isDefault }: { form: CardForm<{ bonuses: BonusForm[] }>; plans: AdminPlan[]; isDefault: boolean }) {
  const { bonuses } = form.value
  const change = (next: BonusForm[]) => form.edit({ bonuses: next })
  const free = (plan: AdminPlan) => !plan.isDefault && !bonuses.some((bonus) => bonus.withPlanId === plan.id)
  const update = (index: number, patch: Partial<BonusForm>) => change(bonuses.map((bonus, item) => item === index ? { ...bonus, ...patch } : bonus))
  const canAdd = bonuses.length < maxBonuses && plans.some(free)
  return <>
    {isDefault && <p className="rounded-xl bg-warning-soft px-3 py-2.5 text-sm text-warning">默认计划的次数不会提高，规则在它不再是默认计划后才生效。</p>}
    {bonuses.length ? <ul className="space-y-3">{bonuses.map((bonus, index) => <li key={index} className="flex flex-wrap items-center gap-2">
      <select required aria-label={`规则 ${index + 1}：同时订阅的计划`} value={bonus.withPlanId} onChange={(event) => update(index, { withPlanId: event.target.value })} className="access-input min-w-0 sm:w-auto sm:flex-1"><option value="" disabled>选择同时订阅的计划</option>{plans.filter((plan) => plan.id === bonus.withPlanId || free(plan)).map((plan) => <option key={plan.id} value={plan.id}>{planLabel(plan.name, plan.projectName)}{plan.isDefault ? '（默认计划，不能作为条件）' : ''}</option>)}</select>
      <label className="flex items-center gap-2 text-sm text-muted-foreground max-sm:flex-1">提高<input type="number" min="1" max="1000" step="1" required aria-label={`规则 ${index + 1}：提高的百分比`} value={bonus.percent} onChange={(event) => update(index, { percent: event.target.value })} className="access-input w-24 tabular-nums max-sm:flex-1"/>%</label>
      <button type="button" aria-label={`删除规则 ${index + 1}`} onClick={() => change(bonuses.filter((_, item) => item !== index))} className="btn btn-ghost btn-icon hover:text-danger"><Trash2 size={16} aria-hidden/></button>
    </li>)}</ul> : <p className="text-sm text-muted-foreground">{canAdd ? '还没有规则。' : '还没有其他可选的计划。'}</p>}
    <button type="button" disabled={!canAdd} onClick={() => change([...bonuses, { withPlanId: '', percent: '10' }])} className="btn btn-secondary"><Plus size={15} aria-hidden/>添加规则</button>
  </>
}

const emptyForm: PlanForm = { projectId: '', name: '', description: '', rank: '100', rateLimit: '60', dailyLimit: '10000', weeklyLimit: '50000', monthlyLimit: '150000', isDefault: false, bonuses: [] }
export function NewPlan() {
  const open = useOpen()
  const { data, error } = useApi<Catalog>('/api/admin/plans')
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const edit = (patch: Partial<PlanForm>) => setForm((current) => ({ ...current, ...patch }))
  useUnsavedWarning(!saving && JSON.stringify(form) !== JSON.stringify(emptyForm))
  const create = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setNotice(null)
    try { const { plan } = await sendJson<{ plan: AdminPlan }>('/api/admin/plans', 'POST', payloadFor(form)); open(`/admin/plans/${encodeURIComponent(plan.id)}`) }
    catch (reason) { setNotice({ tone: 'error', text: messageOf(reason, '没有新建成功') }); setSaving(false) }
  }
  if (!data && !error) return <DetailSkeleton/>
  return <>
    <PageHeader title="新建计划" parent={parent} description="创建后再选择包含的 API 权益。"/>
    <form onSubmit={(event) => void create(event)} className="max-w-3xl"><fieldset disabled={saving} className="min-w-0 space-y-6">
      <Card title="基本信息"><div className="space-y-5"><Field label="适用范围" hint="创建后不能更改"><select value={form.projectId} onChange={(event) => edit({ projectId: event.target.value })} className="access-input"><option value="">全部项目共用</option>{data?.projects.map((project) => <option key={project.id} value={project.id}>只用于“{project.name}”</option>)}</select></Field><BasicFields form={form} edit={edit} projectId={form.projectId}/></div></Card>
      <Card title="调用次数" description="填 -1 表示不限。"><QuotaFields form={form} edit={edit}/></Card>
      {notice && <Notice value={notice}/>}
      <div className="flex justify-end"><button className="btn btn-primary max-sm:w-full">{saving ? '正在新建…' : '新建计划'}</button></div>
    </fieldset></form>
  </>
}
