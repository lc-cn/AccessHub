'use client'

import { useState } from 'react'
import { Check, CircleAlert, Clock3, Minus } from 'lucide-react'
import { Notice } from '@/components/access-hub/ui'
import type { NoticeValue } from '@/components/access-hub/ui'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import type { readAdminOrder } from '@/lib/admin-lists'
import { benefitText, formatDuration, formatFull, formatMoney, formatTime, providerName } from './format'
import { messageOf, sendJson, useApi } from './hooks'
import type { Json } from './hooks'
import { Card, CopyText, DetailColumns, DetailFallback, Facts, PageHeader, RelatedList } from './page'
import { Badge, lifecycles, paymentStatuses, StatusBadge } from './status'
import { DataTable, NameCell } from './table'

type Order = Json<NonNullable<Awaited<ReturnType<typeof readAdminOrder>>>>
type StepState = 'done' | 'doing' | 'waiting' | 'failed' | 'check' | 'none'
type Step = { label: string; detail: string; time?: string | null; state: StepState }
const parent = { label: '订单', href: '/admin/orders' }

export function OrderDetail({ id }: { id: string }) {
  const url = `/api/admin/orders/${encodeURIComponent(id)}`
  const state = useApi<{ order: Order }>(url)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  if (!state.data) return <DetailFallback state={state} name="订单" parent={parent}/>
  const { order } = state.data
  const event = order.providerEvent
  const retryable = event && !['processed', 'ignored'].includes(event.status)

  const retry = async () => {
    setBusy(true); setNotice(null)
    try {
      const { result } = await sendJson<{ result: { outcome: string; error?: string } }>(`/api/admin/afdian-events/${encodeURIComponent(event!.id)}/retry`, 'POST')
      setNotice(result.outcome === 'failed' || result.outcome === 'unknown' ? { tone: 'error', text: `兑换码已发放，但私信没有确认送达：${result.error || '请核对爱发电私信'}` } : { tone: 'success', text: '订单已重新处理。' })
    } catch (error) { setNotice({ tone: 'error', text: messageOf(error, '重新处理失败') }) }
    finally { setBusy(false); await state.reload() }
  }
  const reconcile = async (decision: 'confirmed_sent' | 'confirmed_not_sent') => {
    setNotice(null)
    await sendJson(`${url}/delivery`, 'POST', { decision })
    setNotice({ tone: 'success', text: decision === 'confirmed_sent' ? '已记录私信送达。' : '已安排重新发送私信。' })
    await state.reload()
  }

  return <>
    <PageHeader title={order.externalOfferTitle || order.skuName || '未命名商品'} parent={parent} status={<StatusBadge of={lifecycles} value={order.lifecycle}/>} description={<CopyText value={order.externalOrderId || order.id} label="订单号"/>} action={retryable && <button type="button" disabled={busy} onClick={() => void retry()} className="btn btn-primary">{busy ? '正在处理…' : '重新处理'}</button>}/>
    {notice && <div className="mb-5"><Notice value={notice}/></div>}
    <DetailColumns aside={<>
      <Card title="概要"><Facts items={[
        ['金额', formatMoney(order.currency, order.amount)],
        ['购买时长', `${order.termMonths} 个月`],
        ['渠道', providerName(order.providerId)],
        ['下单时间', <time key="time" dateTime={order.createdAt} title={formatFull(order.createdAt)}>{formatTime(order.createdAt)}</time>],
        ['内部编号', <CopyText key="id" value={order.id} label="内部编号"/>],
      ]}/></Card>
      <Card title="关联对象"><RelatedList empty="还没有关联的商品或用户。" items={[
        ...order.skuId ? [{ key: 'sku', label: order.skuName || order.skuCode || '商品', detail: `商品 ${order.skuCode ?? ''}`, href: `/admin/skus/${encodeURIComponent(order.skuId)}` }] : [],
        ...[...new Map(order.codes.filter((code) => code.redeemedBy).map((code) => [code.redeemedBy, code])).values()].map((code) => ({ key: code.redeemedBy!, label: code.redeemedByName || code.redeemedBy!, detail: '兑换了这个订单', href: `/admin/users/${encodeURIComponent(code.redeemedBy!)}` })),
      ]}/></Card>
    </>}>
      {order.lifecycle === 'unknown' && <section aria-labelledby="check-title" className="rounded-2xl border border-warning/40 bg-warning-soft p-5">
        <h2 id="check-title" className="text-base font-semibold text-warning">需要核对私信是否送达</h2>
        <p className="mt-1 text-sm text-foreground/85">爱发电没有返回明确结果，系统已停止自动重试，避免重复发送。请先在爱发电私信里查看，再选择实际情况。</p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <ConfirmDialog tone="primary" title="记录为已送达" description="确认用户已经收到兑换码私信。记录后不会再发送。" confirmLabel="记录为已送达" pendingLabel="正在记录…" onConfirm={() => reconcile('confirmed_sent')} trigger={<button type="button" className="btn btn-primary">用户已收到</button>}/>
          <ConfirmDialog tone="primary" title="重新发送私信" description="请先确认上一条私信没有送达，否则用户会收到重复的私信。" confirmLabel="重新发送" pendingLabel="正在发送…" onConfirm={() => reconcile('confirmed_not_sent')} trigger={<button type="button" className="btn btn-secondary">没有收到，重新发送</button>}/>
        </div>
      </section>}
      {order.lifecycle === 'failed' && <section aria-labelledby="failed-title" className="rounded-2xl bg-danger-soft p-5 text-danger"><h2 id="failed-title" className="text-base font-semibold">订单处理失败</h2><p className="mt-1 text-sm [overflow-wrap:anywhere]">{event?.error || order.deliveryLastError || '没有记录失败原因。'}</p>{event?.nextAttemptAt && <p className="mt-1 text-sm">系统会在 {formatTime(event.nextAttemptAt)} 自动重试。</p>}</section>}

      <Card title="处理进度"><ol>{stepsOf(order).map((step, index, steps) => <li key={step.label} className="relative flex gap-3 pb-5 last:pb-0">
        {index < steps.length - 1 && <span aria-hidden className="absolute bottom-0 left-[0.8125rem] top-7 w-px bg-border"/>}
        <StepMark state={step.state}/>
        <div className="min-w-0 flex-1 sm:flex sm:justify-between sm:gap-4"><div className="min-w-0"><p className="text-sm font-medium leading-7">{step.label}<span className="sr-only">：{stepLabels[step.state]}</span></p><p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{step.detail}</p></div>{step.time && <time dateTime={step.time} title={formatFull(step.time)} className="shrink-0 text-xs leading-7 tabular-nums text-muted-foreground">{formatTime(step.time)}</time>}</div>
      </li>)}</ol></Card>

      <Card title="兑换码" description={order.codes.length ? `${order.codes.filter((code) => code.redeemedAt).length} / ${order.codes.length} 已兑换` : undefined} flush={order.codes.length > 0}>{order.codes.length ? <DataTable label="兑换码" rows={order.codes} columns={[
        { label: '兑换码', cell: (code) => <CopyText value={code.code} label={`兑换码 ${code.code}`}/> },
        { label: '内容', cell: (code) => <NameCell name={benefitText(code)} detail={formatDuration(code.durationValue, code.durationUnit)}/> },
        { label: '状态', cell: (code) => <Badge tone={code.redeemedAt ? 'neutral' : 'success'}>{code.redeemedAt ? `${formatTime(code.redeemedAt)} 兑换` : '等待兑换'}</Badge> },
      ]}/> : <p className="text-sm text-muted-foreground">还没有发放兑换码。</p>}</Card>

      {order.payments.length > 0 && <Card title="支付" flush><DataTable label="支付" rows={order.payments} columns={[
        { label: '支付单号', cell: (item) => <CopyText value={item.externalPaymentId || item.id} label="支付单号"/> },
        { label: '状态', cell: (item) => <StatusBadge of={paymentStatuses} value={item.status}/> },
        { label: '支付时间', cell: (item) => item.paidAt ? formatTime(item.paidAt) : '—' },
        { label: '金额', numeric: true, cell: (item) => formatMoney(item.currency, item.amount) },
      ]}/></Card>}
    </DetailColumns>
  </>
}

function stepsOf(order: Order): Step[] {
  const { providerEvent: event, codes } = order
  const failed = event?.status === 'failed'
  const redeemed = codes.filter((code) => code.redeemedAt)
  const started = Boolean(event?.processingStartedAt || event?.workflowInstanceId || ['processing', 'workflow_started', 'processed'].includes(event?.status ?? ''))
  const attempts = event && event.attemptCount > 1 ? `，尝试了 ${event.attemptCount} 次` : ''
  const messages: Record<string, Pick<Step, 'detail' | 'state'>> = {
    sent: { detail: '兑换码已通过爱发电私信发送', state: 'done' },
    sending: { detail: '正在发送', state: 'doing' },
    failed: { detail: `发送失败${order.deliveryAttempts ? `，尝试了 ${order.deliveryAttempts} 次` : ''}`, state: 'failed' },
    unknown: { detail: '没有收到明确结果，需要人工核对', state: 'check' },
    not_requested: { detail: '这个订单没有要求发送私信', state: 'none' },
    pending: { detail: codes.length ? '等待发送' : '发放兑换码后发送', state: 'waiting' },
  }
  return [
    { label: '收到付款通知', detail: event ? event.status === 'ignored' ? '通知已收到，不需要处理' : '付款已确认' : '没有保留通知记录', time: event?.createdAt, state: event ? 'done' : 'none' },
    { label: '处理订单', detail: !event ? '没有保留处理记录' : failed ? `处理失败${attempts}` : event.status === 'processed' ? `处理完成${attempts}` : event.status === 'ignored' ? '不需要处理' : started ? '正在处理' : '排队中', time: event?.processedAt ?? event?.processingStartedAt, state: !event || event.status === 'ignored' ? 'none' : failed ? 'failed' : event.status === 'processed' ? 'done' : started ? 'doing' : 'waiting' },
    { label: '发放兑换码', detail: codes.length ? `发放了 ${codes.length} 个` : failed ? '处理失败，没有发放' : '还没有发放', time: codes[0]?.createdAt, state: codes.length ? 'done' : failed ? 'failed' : 'waiting' },
    { label: '发送私信', time: order.deliveredAt || order.deliveryAttemptedAt, ...messages[order.deliveryStatus] ?? messages.pending },
    { label: '用户兑换', detail: !codes.length ? '发放兑换码后，用户可以兑换' : redeemed.length === codes.length ? '全部已兑换' : redeemed.length ? `已兑换 ${redeemed.length} 个，还有 ${codes.length - redeemed.length} 个` : '等待用户兑换', time: redeemed.map((code) => code.redeemedAt).sort().at(-1), state: codes.length && redeemed.length === codes.length ? 'done' : redeemed.length ? 'doing' : 'waiting' },
  ]
}

const stepLabels: Record<StepState, string> = { done: '已完成', doing: '进行中', waiting: '等待', failed: '失败', check: '需要核对', none: '无记录' }
function StepMark({ state }: { state: StepState }) {
  const [style, Icon] = ({ done: ['bg-success-soft text-success', Check], doing: ['bg-aqua-soft text-aqua', Clock3], waiting: ['bg-muted text-muted-foreground', Clock3], failed: ['bg-danger-soft text-danger', CircleAlert], check: ['bg-warning-soft text-warning', CircleAlert], none: ['bg-muted text-muted-foreground', Minus] } as const)[state]
  return <span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-full ${style}`}><Icon size={14}/></span>
}
