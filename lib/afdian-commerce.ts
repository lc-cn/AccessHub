import { createHash } from 'node:crypto'
import { UNLIMITED } from './entitlements.ts'
import { redeemLink } from './redeem-code.ts'

export type AfdianMessageStatus = 'pending' | 'sending' | 'sent' | 'failed' | 'unknown' | 'not_requested'

export function messageDeliveryAction(status: AfdianMessageStatus | undefined) {
  if (status === 'pending' || status === 'failed') return 'send' as const
  if (status === 'sent' || status === 'not_requested') return 'complete' as const
  if (status === 'sending') return 'mark_unknown' as const
  return 'hold' as const
}

/** `reference` names the buyer (lib/storefront.ts), in the remark, which the person paying can see. */
export function afdianCheckoutUrl(planId: string, reference = '') {
  const url = new URL('https://afdian.com/order/create')
  url.searchParams.set('plan_id', planId)
  url.searchParams.set('product_type', '0')
  url.searchParams.set('remark', reference)
  url.searchParams.set('affiliate_code', '')
  return url.toString()
}

const buyerReference = /\bAH-[0-9A-F]{24}\b/

/** The buyer reference an order was started with. Buyers can edit the remark, so it may be missing. */
export function orderBuyerReference(order: Record<string, unknown>) {
  return String(order.remark ?? '').toUpperCase().match(buyerReference)?.[0] ?? null
}

export function orderDurationMonths(value: unknown) {
  const months = Number(value)
  return Number.isInteger(months) && months > 0 ? months : null
}

export function signAfdianOpenApi(token: string, userId: string, paramsJson: string, timestamp: number) {
  return createHash('md5').update(`${token}params${paramsJson}ts${timestamp}user_id${userId}`).digest('hex')
}

const unitNames: Record<string, string> = { day: '天', month: '个月', quarter: '个季度', year: '年' }

/** `ab***@example.com`: enough to recognise one's own account. */
export function maskEmail(email: string) {
  const at = email.lastIndexOf('@')
  return at < 1 ? '***' : `${email.slice(0, Math.min(2, at - 1))}***${email.slice(at)}`
}

/** What was credited without a code, and to whom, so that the payer notices a wrong account. */
export function buildReceiptMessage({ items, email }: { items: { project: string; name: string; months: number }[]; email: string }) {
  return `感谢你在爱发电支持 L2CL！\n\n本次购买已直接到账：\n${items.map((item) => `- ${item.project}：${item.name}，${item.months} 个月`).join('\n')}\n\n到账账号：${maskEmail(email)}\n如果这不是你的账号，请直接回复这条私信联系我们。`
}

export function buildRedemptionMessage({ codes, siteUrl }: { codes: { code: string; durationValue: number; durationUnit: string }[]; siteUrl: string }) {
  const terms = codes.map((item) => item.durationValue === UNLIMITED ? '长期' : `${item.durationValue} ${unitNames[item.durationUnit] ?? item.durationUnit}`)
  const sameTerm = new Set(terms).size === 1
  const codeLines = codes.map((item, index) => `- ${item.code}${sameTerm ? '' : `（${terms[index]}有效）`}`).join('\n')
  const validity = !sameTerm ? '每个兑换码的有效期从成功核销之日算起。' : terms[0] === '长期' ? '权益核销后长期有效。' : `权益自成功核销之日起 ${terms[0]}内有效。`
  return `感谢你在爱发电支持 L2CL！\n\n本次订单兑换码：\n${codeLines}\n\n${validity}请打开 ${codes.length === 1 ? redeemLink(siteUrl, codes[0].code) : `${siteUrl.replace(/\/$/, '')}/redeem-codes`} 登录并完成核销。每个兑换码仅可使用一次，请妥善保管。`
}

export function afdianOpenApiRequest({ token, userId, params, timestamp = Math.floor(Date.now() / 1000) }: { token: string; userId: string; params: Record<string, unknown>; timestamp?: number }) {
  const paramsJson = JSON.stringify(params)
  return { user_id: userId, params: paramsJson, ts: timestamp, sign: signAfdianOpenApi(token, userId, paramsJson, timestamp) }
}

export function buildAfdianMessageRequest({ recipient, content, ...credentials }: { token: string; userId: string; recipient: string; content: string; timestamp?: number }) {
  return afdianOpenApiRequest({ ...credentials, params: { recipient, content } })
}
