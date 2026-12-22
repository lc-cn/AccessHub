'use client'

import { useState } from 'react'
import { ListChecks } from 'lucide-react'
import type { Permission } from '@/components/access-hub/types'
import { Field, Notice } from '@/components/access-hub/ui'
import { planLabel } from '@/lib/plan-tier'
import type { Catalog } from './catalog'
import { PickerDialog } from './dialogs'
import { sendJson, useApi, useCardForm } from './hooks'
import { Card, DetailColumns, DetailFallback, FormCard, PageHeader, RelatedList } from './page'
import { enabledStatus, StatusBadge } from './status'

const parent = { label: 'API 权益', href: '/admin/plans?tab=benefits' }

export function BenefitDetail({ id }: { id: string }) {
  const state = useApi<Catalog>('/api/admin/permissions')
  const benefit = state.data?.permissions.find((item) => item.id === id)
  if (!state.data || !benefit) return <DetailFallback state={state} name=" API 权益" parent={parent}/>
  return <Benefit key={id} benefit={benefit} catalog={state.data} reload={state.reload}/>
}

function Benefit({ benefit, catalog, reload }: { benefit: Permission; catalog: Catalog; reload: () => Promise<void> }) {
  const [notice, setNotice] = useState('')
  const saved = { name: benefit.name, code: benefit.code, description: benefit.description }
  const save = async (patch: Partial<typeof saved & { planIds: string[] }>) => { await sendJson(`/api/admin/permissions/${encodeURIComponent(benefit.id)}`, 'PATCH', { ...saved, planIds: benefit.planIds, ...patch }); await reload() }
  const form = useCardForm(saved, save)
  const plans = catalog.plans.filter((plan) => benefit.planIds.includes(plan.id))
  const services = catalog.services.filter((service) => service.requiredPermissionId === benefit.id)
  return <>
    <PageHeader title={benefit.name} parent={parent} description={benefit.description}/>
    {notice && <div className="mb-5"><Notice value={{ tone: 'success', text: notice }}/></div>}
    <DetailColumns aside={<Card title="需要它的服务"><RelatedList empty="还没有服务需要它。在服务的设置里指定。" items={services.map((service) => ({ key: service.id, label: service.name, detail: service.code, href: `/admin/services/${encodeURIComponent(service.id)}`, aside: <StatusBadge of={enabledStatus} value={String(service.enabled)}/> }))}/></Card>}>
      <Card title="包含它的计划" description="使用这些计划的用户可以调用需要它的服务。改动立即生效。" action={<PickerDialog title="选择计划" description={`选择哪些计划包含“${benefit.name}”。`} searchLabel="搜索计划" submitLabel="保存" chosen={benefit.planIds} choices={catalog.plans.map((plan) => ({ id: plan.id, label: planLabel(plan.name, plan.projectName), detail: plan.description }))} onSave={async (planIds) => { await save({ planIds }); setNotice('包含它的计划已更新。') }} trigger={<button type="button" disabled={!catalog.plans.length} className="btn btn-primary"><ListChecks size={16} aria-hidden/>选择计划</button>}/>}>
        <RelatedList empty="还没有计划包含它，用户无法调用需要它的服务。" items={plans.map((plan) => ({ key: plan.id, label: planLabel(plan.name, plan.projectName), detail: plan.description, href: `/admin/plans/${encodeURIComponent(plan.id)}` }))}/>
      </Card>
      <FormCard title="基本信息" form={form}>
        <Field label="名称"><input required maxLength={80} className="access-input" value={form.value.name} onChange={(event) => form.edit({ name: event.target.value })}/></Field>
        <Field label="编码" hint="其他系统可能用编码识别这项权益，修改前请确认。"><input required className="access-input font-mono" value={form.value.code} onChange={(event) => form.edit({ code: event.target.value.toLowerCase() })}/></Field>
        <Field label="说明（可选）"><textarea rows={2} maxLength={500} className="access-input resize-none" value={form.value.description} onChange={(event) => form.edit({ description: event.target.value })}/></Field>
      </FormCard>
    </DetailColumns>
  </>
}
