import type { RedeemKind } from '@/lib/entitlements'
import { planLabel } from '@/lib/plan-tier'

const day = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
const minute = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
const second = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long', timeStyle: 'medium' })

export const formatDay = (value: string | Date) => day.format(new Date(value))
export const formatTime = (value: string | Date) => minute.format(new Date(value))
export const formatFull = (value: string | Date) => second.format(new Date(value))
export const formatNumber = (value: number | undefined) => (value ?? 0).toLocaleString('zh-CN')
export const formatPercent = (part: number, whole: number) => `${(whole ? part / whole * 100 : 0).toFixed(1)}%`
export const formatQuota = (value: number | null) => value == null || value === -1 ? '不限' : value.toLocaleString('zh-CN')
export const formatMoney = (currency: string, amount: string) => amount ? `${currency === 'CNY' ? '¥' : `${currency} `}${amount}` : '—'

const units = { day: '天', month: '个月', quarter: '个季度', year: '年' }
export const formatDuration = (value: number, unit: string) => value === -1 ? '永久' : `${value} ${units[unit as keyof typeof units] ?? unit}`

export const skuKinds: Record<RedeemKind, string> = { plan: '订阅计划', credits: 'Credits', external: '项目商品' }
/** What buying a SKU or redeeming a code gives. */
export function benefitText(item: { kind: string; credits: number | null; planName: string | null; projectName?: string | null; externalProduct?: string | null }) {
  if (item.kind === 'credits') return `${formatNumber(item.credits ?? 0)} Credits`
  if (item.kind === 'external') return [item.projectName, item.externalProduct].filter(Boolean).join(' · ') || '项目商品'
  return item.planName ? planLabel(item.planName, item.projectName) : '计划已删除'
}

export const providerName = (id: string | null) => id === 'psp-afdian' ? '爱发电' : id || '—'
