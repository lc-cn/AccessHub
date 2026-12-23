'use client'

import { useSearchParams } from 'next/navigation'
import { useState } from 'react'
import type { FormEvent } from 'react'
import type { AfdianMapping, Sku } from '@/components/access-hub/types'
import { Field, Notice } from '@/components/access-hub/ui'
import type { NoticeValue } from '@/components/access-hub/ui'
import { suggestSkuCode } from '@/lib/sku-code'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { groupPlansByScope } from '@/lib/plan-tier'
import type { Catalog } from './catalog'
import { benefitText, formatDay, formatDuration, skuKinds } from './format'
import { messageOf, sendJson, useApi, useCardForm, useListState, useOpen, useUnsavedWarning } from './hooks'
import { Card, CopyText, DangerCard, DangerRow, DetailColumns, DetailFallback, DetailSkeleton, Facts, FormCard, PageHeader, ReadOnlyField, RelatedList, Tabs } from './page'
import { CodeList, IssueCodes, mappingName, NewMapping, saleStatus, skuHref } from './products'
import { enabledStatus, StatusBadge } from './status'

export type SkuTab = 'overview' | 'codes' | 'settings'
type SkuForm = { code: string; name: string; description: string; kind: Sku['kind']; planId: string; credits: string; projectId: string; externalProduct: string; durationValue: string; durationUnit: Sku['durationUnit']; active: boolean }
const parent = { label: '商品', href: '/admin/skus' }
const emptySku: SkuForm = { code: '', name: '', description: '', kind: 'plan', planId: '', credits: '1000', projectId: '', externalProduct: '', durationValue: '1', durationUnit: 'month', active: true }
const formFor = (sku: Sku): SkuForm => ({ code: sku.code, name: sku.name, description: sku.description, kind: sku.kind, planId: sku.planId ?? '', credits: String(sku.credits ?? 1000), projectId: sku.projectId ?? '', externalProduct: sku.externalProduct ?? '', durationValue: String(sku.durationValue), durationUnit: sku.durationUnit, active: sku.active })

export function SkuDetail({ id, tab }: { id: string; tab: SkuTab }) {
  const state = useApi<Catalog>('/api/admin/afdian-mappings')
  const [issued, setIssued] = useState(0)
  const sku = state.data?.skus.find((item) => item.id === id)
  if (!state.data || !sku) return <DetailFallback state={state} name="商品" parent={parent}/>
  const base = skuHref(id)
  const tabs: Array<[SkuTab, string, string]> = [['overview', '概览', base], ['codes', '兑换码', `${base}/codes`], ['settings', '设置', `${base}/settings`]]
  return <>
    <PageHeader title={sku.name} parent={parent} description={sku.description} status={<StatusBadge of={saleStatus} value={String(sku.active)}/>} action={tab === 'settings' ? undefined : <IssueCodes skus={state.data.skus} skuId={id} onIssued={() => setIssued((count) => count + 1)}/>}/>
    <Tabs label={sku.name} items={tabs.map(([key, label, href]) => ({ label, href, current: key === tab }))}/>
    {tab === 'overview' && <SkuOverview sku={sku} catalog={state.data}/>}
    {tab === 'codes' && <SkuCodes key={issued} id={id} base={base}/>}
    {tab === 'settings' && <SkuSettings key={id} sku={sku} catalog={state.data} onSaved={state.reload}/>}
  </>
}

function SkuCodes({ id, base }: { id: string; base: string }) { return <CodeList list={useListState(`${base}/codes`)} skuId={id}/> }

function SkuOverview({ sku, catalog }: { sku: Sku; catalog: Catalog }) {
  const plan = catalog.plans.find((item) => item.id === sku.planId)
  const mappings = catalog.afdianMappings.filter((item) => item.skuId === sku.id)
  return <DetailColumns aside={<Card title="概要"><Facts items={[['编码', <CopyText key="code" value={sku.code} label="商品编码"/>], ['类型', skuKinds[sku.kind]], ['有效期', formatDuration(sku.durationValue, sku.durationUnit)], ['创建时间', formatDay(sku.createdAt)], ['更新时间', formatDay(sku.updatedAt)]]}/></Card>}>
    <Card title="用户会得到"><RelatedList empty="" items={[{ key: 'benefit', label: benefitText({ ...sku, projectName: plan?.projectName ?? sku.projectName }), href: sku.kind === 'plan' && sku.planId ? `/admin/plans/${encodeURIComponent(sku.planId)}` : sku.kind === 'external' && sku.projectId ? `/admin/projects/${encodeURIComponent(sku.projectId)}` : undefined, detail: sku.kind === 'external' ? '由项目负责开通' : '兑换后立即生效', aside: <span className="shrink-0 text-sm">{formatDuration(sku.durationValue, sku.durationUnit)}</span> }]}/></Card>
    <Card title="渠道商品" description={sku.kind === 'external' ? '从购买页付款会自动到账，直接在爱发电付款则发放兑换码。' : '用户购买这些爱发电商品后，自动发放这个商品的兑换码。'} action={sku.active ? <NewMapping catalog={catalog} skuId={sku.id}/> : undefined}><RelatedList empty="还没有连接渠道商品，目前只能手动生成兑换码。" items={mappings.map((item) => ({ key: item.id, label: mappingName(item), detail: `每件发 ${item.codesPerItem} 个兑换码`, href: `/admin/afdian/mappings/${encodeURIComponent(item.id)}`, aside: <StatusBadge of={enabledStatus} value={String(item.enabled)}/> }))}/></Card>
  </DetailColumns>
}

function SkuSettings({ sku, catalog, onSaved }: { sku: Sku; catalog: Catalog; onSaved: () => Promise<void> }) {
  const saved = formFor(sku)
  const save = async (patch: Partial<SkuForm>) => { await sendJson(`/api/admin/skus/${encodeURIComponent(sku.id)}`, 'PATCH', { ...saved, ...patch }); await onSaved() }
  const basics = useCardForm({ name: saved.name, code: saved.code, description: saved.description }, save)
  const content = useCardForm({ kind: saved.kind, planId: saved.planId, credits: saved.credits, projectId: saved.projectId, externalProduct: saved.externalProduct, durationValue: saved.durationValue, durationUnit: saved.durationUnit }, save)
  const mappings = catalog.afdianMappings.filter((item) => item.skuId === sku.id && item.enabled).length
  return <div className="space-y-6">
    <FormCard title="基本信息" form={basics}><BasicFields form={basics.value} edit={basics.edit}/></FormCard>
    <FormCard title="商品内容" description="只影响以后生成的兑换码，已经生成的不变。" form={content}><ContentFields form={content.value} edit={content.edit} catalog={catalog}/></FormCard>
    <DangerCard>{sku.active
      ? <DangerRow title="停售这个商品" detail="停售后不能再生成兑换码或连接渠道商品，已经发放的兑换码仍然可以使用。"><ConfirmDialog title={`停售“${sku.name}”`} description={<>停售后不能再手动生成兑换码。{mappings > 0 && `还有 ${mappings} 个启用的渠道商品对应它，请同时停用它们。`}可以随时恢复在售。</>} confirmLabel="停售商品" pendingLabel="正在停售…" onConfirm={() => save({ active: false })} trigger={<button type="button" className="btn btn-danger-quiet">停售商品</button>}/></DangerRow>
      : <DangerRow title="恢复在售" detail="恢复后可以重新生成兑换码和连接渠道商品。"><ConfirmDialog tone="primary" title={`恢复“${sku.name}”在售`} description="恢复后可以重新生成兑换码和连接渠道商品。" confirmLabel="恢复在售" pendingLabel="正在恢复…" onConfirm={() => save({ active: true })} trigger={<button type="button" className="btn btn-secondary">恢复在售</button>}/></DangerRow>}</DangerCard>
  </div>
}

type Basics = Pick<SkuForm, 'name' | 'code' | 'description'>
function BasicFields({ form, edit }: { form: Basics; edit: (patch: Partial<Basics>) => void }) {
  return <>
    <Field label="名称"><input required className="access-input" value={form.name} onChange={(event) => edit({ name: event.target.value })} placeholder="专业版月卡"/></Field>
    <Field label="编码" hint="2 到 64 位大写字母、数字、点、横线或下划线"><input required className="access-input font-mono" value={form.code} onChange={(event) => edit({ code: event.target.value.toUpperCase() })} placeholder="PRO-1M"/></Field>
    <Field label="说明（可选）"><textarea rows={2} className="access-input resize-none" value={form.description} onChange={(event) => edit({ description: event.target.value })}/></Field>
  </>
}

type Content = Omit<SkuForm, 'code' | 'name' | 'description' | 'active'>
function ContentFields({ form, edit, catalog }: { form: Content; edit: (patch: Partial<Content>) => void; catalog: Catalog }) {
  // A project opens its service for whole months.
  const changeKind = (kind: Sku['kind']) => edit(kind === 'external' ? { kind, durationUnit: 'month', durationValue: Number(form.durationValue) > 0 ? form.durationValue : '1' } : { kind })
  const forever = form.durationValue === '-1'
  return <>
    <Field label="类型"><select className="access-input" value={form.kind} onChange={(event) => changeKind(event.target.value as Sku['kind'])}><option value="plan">订阅计划</option><option value="credits">Credits</option><option value="external">项目商品（由下游项目开通）</option></select></Field>
    {form.kind === 'plan' && <Field label="订阅计划"><select required className="access-input" value={form.planId} onChange={(event) => edit({ planId: event.target.value })}><option value="" disabled>选择计划</option>{groupPlansByScope(catalog.plans).map((group) => <optgroup key={group.projectId ?? ''} label={group.projectName ?? '共享计划'}>{group.plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}</optgroup>)}</select></Field>}
    {form.kind === 'credits' && <Field label="Credits 数量"><input type="number" min="1" required className="access-input tabular-nums" value={form.credits} onChange={(event) => edit({ credits: event.target.value })}/></Field>}
    {form.kind === 'external' && <><Field label="负责开通的项目" hint={catalog.projects.length ? undefined : '还没有项目，请先新增项目。'}><select required className="access-input" value={form.projectId} onChange={(event) => edit({ projectId: event.target.value })}><option value="" disabled>选择项目</option>{catalog.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></Field><Field label="项目商品标识" hint="必须和项目里的商品或套餐标识完全一致，区分大小写。写错时，项目收到购买也不会开通。"><input required list="known-products" maxLength={128} pattern="\S+" title="不能包含空格" className="access-input font-mono" value={form.externalProduct} onChange={(event) => edit({ externalProduct: event.target.value })} placeholder="basic"/></Field><datalist id="known-products">{[...new Set(catalog.skus.filter((sku) => sku.projectId === form.projectId && sku.externalProduct).map((sku) => sku.externalProduct!))].map((value) => <option key={value} value={value}/>)}</datalist></>}
    {form.kind === 'external' ? <Field label="有效期（月）"><input type="number" min="1" step="1" required className="access-input tabular-nums" value={form.durationValue} onChange={(event) => edit({ durationValue: event.target.value })}/></Field> : <div className="grid grid-cols-2 gap-4">
      <Field label="有效期"><select className="access-input" value={forever ? 'forever' : form.durationUnit} onChange={(event) => edit(event.target.value === 'forever' ? { durationValue: '-1' } : { durationUnit: event.target.value as Sku['durationUnit'], durationValue: forever ? '1' : form.durationValue })}><option value="day">按天</option><option value="month">按月</option><option value="quarter">按季度</option><option value="year">按年</option><option value="forever">永久</option></select></Field>
      {!forever && <Field label="时长"><input type="number" min="1" required className="access-input tabular-nums" value={form.durationValue} onChange={(event) => edit({ durationValue: event.target.value })}/></Field>}
    </div>}
  </>
}

export function NewSku() {
  const open = useOpen()
  const { data, error } = useApi<Catalog>('/api/admin/afdian-mappings')
  const projectId = useSearchParams().get('project') ?? ''
  const initial: SkuForm = projectId ? { ...emptySku, kind: 'external', projectId } : emptySku
  const [form, setForm] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const edit = (patch: Partial<SkuForm>) => setForm((current) => ({ ...current, ...patch }))
  useUnsavedWarning(!saving && JSON.stringify(form) !== JSON.stringify(initial))
  // Filled in until the admin writes a code of their own.
  const project = form.kind === 'external' ? data?.projects.find((item) => item.id === form.projectId) : undefined
  const shown = { ...form, code: form.code || (project ? suggestSkuCode(project.code, form.externalProduct, form.durationValue) : '') }
  const create = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setNotice(null)
    try { const { sku } = await sendJson<{ sku: Sku }>('/api/admin/skus', 'POST', shown); open(skuHref(sku.id)) }
    catch (reason) { setNotice({ tone: 'error', text: messageOf(reason, '没有新建成功') }); setSaving(false) }
  }
  if (!data) return error ? <Notice value={{ tone: 'error', text: error }}/> : <DetailSkeleton/>
  return <>
    <PageHeader title="新建商品" parent={parent} description="创建后可以连接渠道商品，或手动生成兑换码。"/>
    <form onSubmit={(event) => void create(event)} className="max-w-3xl"><fieldset disabled={saving} className="min-w-0 space-y-6">
      <Card title="商品内容"><div className="space-y-5"><ContentFields form={form} edit={edit} catalog={data}/></div></Card>
      <Card title="基本信息"><div className="space-y-5"><BasicFields form={shown} edit={edit}/></div></Card>
      {notice && <Notice value={notice}/>}
      <div className="flex justify-end"><button className="btn btn-primary max-sm:w-full">{saving ? '正在新建…' : '新建商品'}</button></div>
    </fieldset></form>
  </>
}

const mappingParent = { label: '渠道商品', href: '/admin/skus?tab=mappings' }
export function MappingDetail({ id }: { id: string }) {
  const state = useApi<Catalog>('/api/admin/afdian-mappings')
  const mapping = state.data?.afdianMappings.find((item) => item.id === id)
  if (!state.data || !mapping) return <DetailFallback state={state} name="渠道商品" parent={mappingParent}/>
  return <Mapping key={id} mapping={mapping} catalog={state.data} reload={state.reload}/>
}

function Mapping({ mapping, catalog, reload }: { mapping: AfdianMapping; catalog: Catalog; reload: () => Promise<void> }) {
  const open = useOpen()
  const name = mappingName(mapping)
  const saved = { name: mapping.name, skuId: mapping.skuId, codesPerItem: String(mapping.codesPerItem) }
  const save = async (patch: Partial<typeof saved & { enabled: boolean }>) => {
    await sendJson('/api/admin/afdian-mappings', 'POST', { externalOfferType: mapping.externalOfferType, externalOfferId: mapping.externalOfferId, enabled: mapping.enabled, ...saved, ...patch }); await reload()
  }
  const form = useCardForm(saved, save)
  const remove = async () => { await sendJson(`/api/admin/afdian-mappings/${encodeURIComponent(mapping.id)}`, 'DELETE'); open(mappingParent.href) }
  return <>
    <PageHeader title={name} parent={mappingParent} status={<StatusBadge of={enabledStatus} value={String(mapping.enabled)}/>}/>
    <div className="space-y-6">
      <FormCard title="对应关系" description="订单里的购买月数优先于计划类商品的有效期。项目商品按商品月数乘以购买月数开通。" form={form}>
        <ReadOnlyField label={mapping.externalOfferType === 'sku' ? '爱发电型号 ID' : '爱发电方案 ID'} value={mapping.externalOfferId} hint="连接后不能修改。需要更换时，请重新连接一个渠道商品。"/>
        <Field label="显示名称（可选）"><input maxLength={120} className="access-input" value={form.value.name} onChange={(event) => form.edit({ name: event.target.value })}/></Field>
        <Field label="对应商品"><select required className="access-input" value={form.value.skuId} onChange={(event) => form.edit({ skuId: event.target.value })}>{catalog.skus.filter((sku) => sku.active || sku.id === mapping.skuId).map((sku) => <option key={sku.id} value={sku.id}>{sku.name}（{sku.code}）{sku.active ? '' : '，已停售'}</option>)}</select></Field>
        <Field label="每件发码数"><input type="number" min="1" max="1000" required className="access-input tabular-nums" value={form.value.codesPerItem} onChange={(event) => form.edit({ codesPerItem: event.target.value })}/></Field>
      </FormCard>
      <DangerCard>
        {mapping.enabled
          ? <DangerRow title="停用" detail="停用后，购买这个爱发电商品的新订单不会自动发放兑换码。"><ConfirmDialog title={`停用“${name}”`} description="新订单不会自动发放兑换码，需要人工处理。可以随时重新启用。" confirmLabel="停用" pendingLabel="正在停用…" onConfirm={() => save({ enabled: false })} trigger={<button type="button" className="btn btn-danger-quiet">停用</button>}/></DangerRow>
          : <DangerRow title="启用" detail="启用后，新订单会自动发放兑换码。"><ConfirmDialog tone="primary" title={`启用“${name}”`} description="启用后，新订单会自动发放兑换码。" confirmLabel="启用" pendingLabel="正在启用…" onConfirm={() => save({ enabled: true })} trigger={<button type="button" className="btn btn-secondary">启用</button>}/></DangerRow>}
        <DangerRow title="删除" detail="删除后新订单无法自动处理，已有的订单和兑换码不受影响。"><ConfirmDialog title={`删除“${name}”`} description="删除后，购买这个爱发电商品的新订单无法自动发放兑换码。已有的订单和兑换码不受影响。" confirmLabel="删除" pendingLabel="正在删除…" onConfirm={remove} trigger={<button type="button" className="btn btn-danger-quiet">删除</button>}/></DangerRow>
      </DangerCard>
    </div>
  </>
}
