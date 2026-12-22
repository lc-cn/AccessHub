'use client'

import { useState } from 'react'
import { Gift } from 'lucide-react'
import type { AdminUserDetailData } from '@/components/access-hub/types'
import { Field, Notice } from '@/components/access-hub/ui'
import type { NoticeValue } from '@/components/access-hub/ui'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { groupPlansByScope, planLabel } from '@/lib/plan-tier'
import { FormDialog } from './dialogs'
import { formatDay, formatMoney, formatNumber, formatPercent, formatTime } from './format'
import { reauthenticateFor, sendJson, useApi } from './hooks'
import { Card, CopyText, DangerCard, DangerRow, DetailColumns, DetailFallback, Facts, Figures, PageHeader, RelatedList, Tabs } from './page'
import { Badge, callOutcomes, deliveryStatuses, StatusBadge, subscriptionStatuses, userRoles } from './status'
import { DataTable, Day, NameCell } from './table'

export type UserTab = 'overview' | 'entitlements' | 'keys' | 'orders' | 'calls'
const parent = { label: '用户', href: '/admin/users' }
const sources: Record<string, string> = { admin: '管理员补发', subscription: '订阅', redeem: '兑换码', default: '默认计划' }
const signIns: Record<string, string> = { credential: '邮箱密码', github: 'GitHub', profilehub: 'ProfileHub' }

export function UserDetail({ id, tab }: { id: string; tab: UserTab }) {
  const url = `/api/admin/users/${encodeURIComponent(id)}`
  const state = useApi<AdminUserDetailData>(url)
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const { data } = state
  if (!data) return <DetailFallback state={state} name="用户" parent={parent}/>
  const { user } = data
  const name = user.name || '未命名用户'
  const base = `/admin/users/${encodeURIComponent(id)}`
  const tabs: Array<[UserTab, string, string]> = [['overview', '概览', base], ['entitlements', '权益', `${base}/entitlements`], ['keys', 'API Key', `${base}/keys`], ['orders', '订单', `${base}/orders`], ['calls', '调用记录', `${base}/calls`]]
  const active = data.entitlements.filter((item) => item.active)

  const revokeKey = async (keyId: string, keyName: string) => {
    try { await sendJson(`${url}/api-keys/${encodeURIComponent(keyId)}`, 'DELETE') }
    catch (error) { if (reauthenticateFor(error)) return; throw error }
    setNotice({ tone: 'success', text: `已撤销“${keyName}”，使用它的程序会立即停止工作。` }); await state.reload()
  }

  return <>
    <PageHeader title={name} parent={parent} status={<><StatusBadge of={userRoles} value={user.role}/>{user.suspendedAt && <Badge tone="danger">已暂停使用</Badge>}</>} description={user.email} action={<GrantDialog url={url} data={data} onGranted={async (text) => { setNotice({ tone: 'success', text }); await state.reload() }}/>}/>
    <Tabs label={name} items={tabs.map(([key, label, href]) => ({ label, href, current: key === tab }))}/>
    {notice && <div className="mb-5"><Notice value={notice}/></div>}

    {tab === 'overview' && <DetailColumns aside={<>
      <Card title="账号"><Facts items={[
        ['用户 ID', <CopyText key="id" value={user.id} label="用户 ID"/>],
        ['注册时间', formatDay(user.createdAt)],
        ['邮箱', user.emailVerified ? '已验证' : '未验证'],
        ['登录方式', data.security.identities.length ? <span key="sign-ins" className="flex flex-col items-end gap-1">{data.security.identities.map((item) => <span key={item.id} className="inline-flex flex-wrap items-center justify-end gap-1.5">{signIns[item.provider] ?? item.provider}{item.disabledAt && <Badge tone="danger">已在 ProfileHub 停用</Badge>}</span>)}</span> : '无'],
        ['Passkey', `${data.security.passkeyCount} 个`],
        ['两步验证', data.security.hasTotp || user.twoFactorEnabled ? '已启用' : '未启用'],
        ['登录中的设备', `${data.security.activeSessionCount} 个`],
      ]}/></Card>
    </>}>
      <Figures items={[
        { label: '有效计划', value: formatNumber(active.length), detail: active.length ? undefined : '使用默认计划', href: `${base}/entitlements` },
        { label: '剩余 Credits', value: formatNumber(data.summary.creditsRemaining), href: `${base}/entitlements` },
        { label: '近 30 天请求', value: formatNumber(data.summary.requests30d), detail: data.summary.requests30d ? `${formatPercent(data.summary.successfulRequests30d, data.summary.requests30d)} 成功` : undefined, href: `${base}/calls` },
        { label: '订单', value: formatNumber(data.summary.orderCount), href: `${base}/orders` },
      ]}/>
      <Card title="当前计划" description="默认计划始终包含，这里只列出额外获得的计划。"><RelatedList empty="没有额外计划，使用默认计划。" items={active.map((item) => ({ key: item.id, label: planLabel(item.planName, item.projectName), href: `/admin/plans/${item.planId}`, detail: `来自${sources[item.source] ?? item.source}`, aside: <span className="shrink-0 text-xs text-muted-foreground">{item.expiresAt ? `${formatDay(item.expiresAt)} 到期` : '永久'}</span> }))}/></Card>
      <Card title="订阅"><RelatedList empty="没有订阅记录。" items={data.subscriptions.map((item) => ({ key: item.id, label: item.planName, detail: item.currentPeriodEnd ? `当前周期到 ${formatDay(item.currentPeriodEnd)}` : '还没有开始计费', aside: <StatusBadge of={subscriptionStatuses} value={item.status}/> }))}/></Card>
      <SuspensionCard url={url} name={name} suspendedAt={user.suspendedAt} onChanged={async (text) => { setNotice({ tone: 'success', text }); window.scrollTo({ top: 0 }); await state.reload() }}/>
    </DetailColumns>}

    {tab === 'entitlements' && <div className="space-y-6">
      <Card title="计划" description="购买、兑换和补发得到的计划。" flush>{data.entitlements.length ? <DataTable label="计划" rows={data.entitlements} columns={[
        { label: '计划', cell: (item) => <NameCell href={`/admin/plans/${item.planId}`} name={planLabel(item.planName, item.projectName)} detail={`来自${sources[item.source] ?? item.source}`}/> },
        { label: '状态', cell: (item) => <Badge tone={item.active ? 'success' : 'neutral'}>{item.active ? '有效' : '已失效'}</Badge> },
        { label: '开始时间', cell: (item) => <Day value={item.startsAt}/> },
        { label: '到期时间', cell: (item) => item.expiresAt ? <Day value={item.expiresAt}/> : '永久' },
      ]}/> : <p className="px-5 pb-5 text-sm text-muted-foreground">没有额外计划，使用默认计划。</p>}</Card>
      <Card title="Credits" description="先到期的先使用。" flush>{data.credits.length ? <DataTable label="Credits" rows={data.credits} columns={[
        { label: '来源', cell: (item) => <NameCell name={sources[item.source] ?? item.source}/> },
        { label: '状态', cell: (item) => <Badge tone={item.active ? 'success' : 'neutral'}>{item.active ? '可用' : '已失效'}</Badge> },
        { label: '获得时间', cell: (item) => <Day value={item.createdAt}/> },
        { label: '到期时间', cell: (item) => item.expiresAt ? <Day value={item.expiresAt}/> : '永久' },
        { label: '剩余 / 总数', numeric: true, cell: (item) => `${formatNumber(item.remainingCredits)} / ${formatNumber(item.credits)}` },
      ]}/> : <p className="px-5 pb-5 text-sm text-muted-foreground">没有 Credits。</p>}</Card>
    </div>}

    {tab === 'keys' && (data.apiKeys.length ? <DataTable label="API Key" rows={data.apiKeys} columns={[
      { label: '名称', cell: (item) => <NameCell name={item.name} detail={<code>{item.prefix}</code>}/> },
      { label: '类型', cell: (item) => item.kind === 'default' ? '系统默认' : '用户创建' },
      { label: '创建时间', cell: (item) => <Day value={item.createdAt}/> },
      { label: '最近使用', cell: (item) => item.lastUsedAt ? <Day value={item.lastUsedAt}/> : '尚未使用' },
      { label: '操作', action: true, cell: (item) => <ConfirmDialog title={`撤销“${item.name}”`} description={<>使用此 Key 的程序会立即停止工作，不能恢复。{item.kind === 'default' && '用户下次登录使用时，系统会自动签发新的默认 Key。'}</>} confirmLabel="撤销 Key" pendingLabel="正在撤销…" onConfirm={() => revokeKey(item.id, item.name)} trigger={<button type="button" aria-label={`撤销 ${item.name}`} className="btn btn-danger-quiet px-3">撤销</button>}/> },
    ]}/> : <Card title="API Key"><p className="text-sm text-muted-foreground">没有有效的 API Key。用户登录后可以在个人空间创建。</p></Card>)}

    {tab === 'orders' && (data.orders.length ? <DataTable label="最近订单" rows={data.orders} href={(item) => `/admin/orders/${encodeURIComponent(item.id)}`} columns={[
      { label: '商品', cell: (item) => <NameCell href={`/admin/orders/${encodeURIComponent(item.id)}`} name={item.title || '未命名商品'} detail={item.externalOrderId || item.id}/> },
      { label: '交付', cell: (item) => <StatusBadge of={deliveryStatuses} value={item.deliveryStatus}/> },
      { label: '下单时间', cell: (item) => <Day value={item.createdAt}/> },
      { label: '金额', numeric: true, cell: (item) => formatMoney(item.currency, item.amount) },
    ]}/> : <Card title="订单"><p className="text-sm text-muted-foreground">没有订单。用户兑换订单里的兑换码后，订单会关联到这里。</p></Card>)}

    {tab === 'calls' && (data.recentCalls.length ? <DataTable label="最近调用" rows={data.recentCalls} columns={[
      { label: 'API', cell: (item) => <NameCell name={<code>{item.serviceCode}/{item.apiCode}</code>} detail={formatTime(item.createdAt)}/> },
      { label: '结果', cell: (item) => <StatusBadge of={callOutcomes} value={item.outcome}/> },
      { label: '响应码', numeric: true, cell: (item) => item.responseStatus },
      { label: '耗时', numeric: true, cell: (item) => `${formatNumber(item.durationMs)} ms` },
      { label: '计费次数', numeric: true, cell: (item) => formatNumber(item.chargedUsageUnits) },
    ]}/> : <Card title="调用记录"><p className="text-sm text-muted-foreground">还没有调用过 API。</p></Card>)}
  </>
}

function GrantDialog({ url, data, onGranted }: { url: string; data: AdminUserDetailData; onGranted: (text: string) => Promise<void> }) {
  const plans = data.plans.filter((plan) => !plan.isDefault)
  const initial = { kind: plans.length ? 'plan' : 'credits', planId: plans[0]?.id ?? '', credits: '1000', durationDays: '30', reason: '' }
  const [form, setForm] = useState(initial)
  const edit = (patch: Partial<typeof initial>) => setForm((current) => ({ ...current, ...patch }))
  const grant = async () => {
    await sendJson(`${url}/entitlements`, 'POST', { kind: form.kind, planId: form.planId, credits: Number(form.credits), durationDays: Number(form.durationDays), reason: form.reason })
    await onGranted(form.kind === 'plan' ? '已补发计划，立即生效。' : `已补发 ${formatNumber(Number(form.credits))} Credits。`)
  }
  return <FormDialog title="补发权益" description="补发后立即生效，并记入运行记录。需要近期完成过身份验证。" submitLabel="补发权益" pendingLabel="正在补发…" disabled={form.reason.trim().length < 4 || (form.kind === 'plan' && !form.planId)} onOpen={() => setForm(initial)} onSubmit={grant} trigger={<button type="button" className="btn btn-primary"><Gift size={16} aria-hidden/>补发权益</button>}>
    <Field label="补发内容"><select value={form.kind} onChange={(event) => edit({ kind: event.target.value })} className="access-input"><option value="plan" disabled={!plans.length}>订阅计划</option><option value="credits">Credits</option></select></Field>
    {form.kind === 'plan'
      ? <Field label="订阅计划"><select value={form.planId} onChange={(event) => edit({ planId: event.target.value })} className="access-input">{groupPlansByScope(plans.map((plan) => ({ ...plan, projectId: plan.projectName }))).map((group) => <optgroup key={group.projectId ?? ''} label={group.projectName ?? '共享计划'}>{group.plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}</optgroup>)}</select></Field>
      : <Field label="Credits 数量"><input type="number" min="1" max="10000000" required value={form.credits} onChange={(event) => edit({ credits: event.target.value })} className="access-input tabular-nums"/></Field>}
    <Field label="有效期"><select value={form.durationDays} onChange={(event) => edit({ durationDays: event.target.value })} className="access-input"><option value="7">7 天</option><option value="30">30 天</option><option value="90">90 天</option><option value="365">1 年</option><option value="-1">永久</option></select></Field>
    <Field label="补发原因" hint="4 到 240 个字，例如订单异常补偿和工单号"><textarea required minLength={4} maxLength={240} rows={3} value={form.reason} onChange={(event) => edit({ reason: event.target.value })} className="access-input resize-none"/></Field>
  </FormDialog>
}

/** 只影响 AccessHub。登录身份是否停用由 ProfileHub 决定，和这里互不影响。 */
function SuspensionCard({ url, name, suspendedAt, onChanged }: { url: string; name: string; suspendedAt: string | null; onChanged: (text: string) => Promise<void> }) {
  const [reason, setReason] = useState('')
  const suspend = !suspendedAt
  const verb = suspend ? '暂停' : '恢复'
  const change = async () => {
    await sendJson(`${url}/suspension`, 'PUT', { suspended: suspend, reason })
    await onChanged(`已${verb}“${name}”的 API 调用和兑换。`)
  }
  return <DangerCard><DangerRow title={`${verb}使用`} detail={`${suspendedAt ? `已于 ${formatTime(suspendedAt)} 暂停。` : ''}只影响 AccessHub 的 API 调用和兑换，用户仍可以登录和查看。要禁止登录所有项目，请在 ProfileHub 停用账号。`}>
    <FormDialog tone={suspend ? 'danger' : 'primary'} title={`${verb}“${name}”`} description={suspend ? '使用该用户 API Key 的程序会立即停止工作，用户也不能兑换。API Key、计划和 Credits 都会保留，可以随时恢复。' : '未撤销的 API Key 会立即恢复使用。如果 Key 已经泄露，请先逐个撤销。'} submitLabel={`${verb}使用`} pendingLabel={`正在${verb}…`} disabled={reason.trim().length < 4} onOpen={() => setReason('')} onSubmit={change} trigger={<button type="button" className={suspend ? 'btn btn-danger-quiet' : 'btn btn-secondary'}>{verb}使用</button>}>
      <Field label={`${verb}原因`} hint="4 到 240 个字，会写入运行记录"><textarea required minLength={4} maxLength={240} rows={3} value={reason} onChange={(event) => setReason(event.target.value)} className="access-input resize-none"/></Field>
    </FormDialog>
  </DangerRow></DangerCard>
}
