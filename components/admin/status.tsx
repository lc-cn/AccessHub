import type { ReactNode } from 'react'

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral'
const tones: Record<StatusTone, string> = {
  success: 'bg-success-soft text-success', warning: 'bg-warning-soft text-warning', danger: 'bg-danger-soft text-danger', info: 'bg-aqua-soft text-aqua', neutral: 'bg-muted text-muted-foreground',
}
export function Badge({ tone = 'neutral', children }: { tone?: StatusTone; children: ReactNode }) {
  return <span className={`inline-block w-fit shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-2xs font-medium ${tones[tone]}`}>{children}</span>
}

type Statuses = Record<string, { label: string; tone: StatusTone }>
export function StatusBadge({ of, value }: { of: Statuses; value: string }) {
  const status = Object.hasOwn(of, value) ? of[value] : { label: value, tone: 'neutral' as const }
  return <Badge tone={status.tone}>{status.label}</Badge>
}

export const enabledStatus: Statuses = { true: { label: '启用', tone: 'success' }, false: { label: '停用', tone: 'neutral' } }
export const userRoles: Statuses = { admin: { label: '管理员', tone: 'info' }, user: { label: '普通用户', tone: 'neutral' } }
export const userFilters: Statuses = { ...userRoles, suspended: { label: '已暂停使用', tone: 'danger' } }
export const lifecycles: Statuses = {
  complete: { label: '已完成', tone: 'success' }, processing: { label: '处理中', tone: 'info' }, waiting: { label: '等待处理', tone: 'neutral' },
  failed: { label: '处理失败', tone: 'danger' }, unknown: { label: '待核对私信', tone: 'warning' }, unavailable: { label: '历史记录', tone: 'neutral' },
}
export const deliveryStatuses: Statuses = {
  sent: { label: '私信已发送', tone: 'success' }, sending: { label: '正在发送私信', tone: 'info' }, pending: { label: '等待发送', tone: 'neutral' },
  failed: { label: '私信发送失败', tone: 'danger' }, unknown: { label: '待核对私信', tone: 'warning' }, not_requested: { label: '无需发送', tone: 'neutral' },
}
export const codeStates: Statuses = { available: { label: '可兑换', tone: 'success' }, redeemed: { label: '已兑换', tone: 'neutral' }, expired: { label: '已过期', tone: 'warning' } }
export const paymentStatuses: Statuses = { succeeded: { label: '已支付', tone: 'success' }, pending: { label: '待支付', tone: 'warning' }, failed: { label: '支付失败', tone: 'danger' }, refunded: { label: '已退款', tone: 'neutral' }, canceled: { label: '已取消', tone: 'neutral' } }
export const eventStatuses: Statuses = {
  received: { label: '已接收', tone: 'neutral' }, queued: { label: '排队中', tone: 'info' }, processing: { label: '处理中', tone: 'info' }, workflow_started: { label: '处理中', tone: 'info' },
  processed: { label: '已处理', tone: 'success' }, ignored: { label: '已忽略', tone: 'neutral' }, failed: { label: '处理失败', tone: 'danger' },
}
export const subscriptionStatuses: Statuses = {
  pending_activation: { label: '待激活', tone: 'warning' }, trialing: { label: '试用中', tone: 'info' }, active: { label: '生效中', tone: 'success' }, past_due: { label: '逾期', tone: 'danger' },
  paused: { label: '已暂停', tone: 'warning' }, canceled: { label: '已取消', tone: 'neutral' }, expired: { label: '已过期', tone: 'neutral' },
}
export const callOutcomes: Statuses = { success: { label: '成功', tone: 'success' }, rejected: { label: '被拒绝', tone: 'warning' }, upstream_error: { label: '服务出错', tone: 'danger' } }
export const purchaseDeliveries: Statuses = {
  pending: { label: '等待投递', tone: 'warning' }, delivering: { label: '投递中', tone: 'info' }, delivered: { label: '已送达', tone: 'success' }, failed: { label: '投递失败', tone: 'danger' }, pull_only: { label: '等待项目拉取', tone: 'neutral' },
}
export const deadLetterStatuses: Statuses = { pending: { label: '待处理', tone: 'warning' }, replaying: { label: '重试中', tone: 'info' }, replayed: { label: '已重试', tone: 'success' }, dismissed: { label: '已忽略', tone: 'neutral' } }
