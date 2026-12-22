import { parseDuration, parseLimit, parsePositiveInteger, type EntitlementUnit, type RedeemKind } from './entitlements.ts'

type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string }

export type SubscriptionPlanPolicyInput = {
  name: string
  description: string
  rank: number
  rateLimit: number
  dailyLimit: number
  weeklyLimit: number
  monthlyLimit: number
  isDefault: boolean
}

export type PlanBonusInput = { withPlanId: string; percent: number }

export type BenefitInput = {
  kind: RedeemKind
  planId: string | null
  credits: number | null
  projectId: string | null
  externalProduct: string | null
  durationValue: number
  durationUnit: EntitlementUnit
}

function invalidQuotaOrder(shorter: number, longer: number) {
  return shorter !== -1 && longer !== -1 && longer < shorter
}

export function parseSubscriptionPlanPolicyInput(body: Record<string, unknown>, rateLimitFallback = -1): ParseResult<SubscriptionPlanPolicyInput> {
  const name = String(body.name || '').trim()
  const rateLimit = parseLimit(body.rateLimit, rateLimitFallback)
  const dailyLimit = parseLimit(body.dailyLimit)
  const weeklyLimit = parseLimit(body.weeklyLimit)
  const monthlyLimit = parseLimit(body.monthlyLimit)
  const rank = Number(body.rank ?? 0)
  if (!name) return { ok: false, error: '请输入订阅计划名称' }
  if (rateLimit == null || dailyLimit == null || weeklyLimit == null || monthlyLimit == null) return { ok: false, error: '配额必须为正整数或 -1（无限制）' }
  if (!Number.isSafeInteger(rank) || rank < 0) return { ok: false, error: '计划阶梯必须是大于或等于 0 的整数' }
  if (invalidQuotaOrder(dailyLimit, weeklyLimit)) return { ok: false, error: '每周配额不能低于每日配额' }
  if (invalidQuotaOrder(dailyLimit, monthlyLimit) || invalidQuotaOrder(weeklyLimit, monthlyLimit)) return { ok: false, error: '每月配额不能低于较短周期配额' }
  return { ok: true, value: { name, description: String(body.description || '').trim(), rank, rateLimit, dailyLimit, weeklyLimit, monthlyLimit, isDefault: Boolean(body.isDefault) } }
}

/** Bonus rules of one plan; null when the request leaves them unchanged. */
export function parsePlanBonuses(value: unknown): ParseResult<PlanBonusInput[] | null> {
  if (value === undefined) return { ok: true, value: null }
  if (!Array.isArray(value) || value.length > 20) return { ok: false, error: '每个计划最多设置 20 条额度加成' }
  const bonuses: PlanBonusInput[] = []
  for (const item of value as Array<Record<string, unknown> | null>) {
    const withPlanId = String(item?.withPlanId || '').trim()
    const percent = Number(item?.percent)
    if (!withPlanId) return { ok: false, error: '请选择需要同时订阅的计划' }
    if (!Number.isInteger(percent) || percent < 1 || percent > 1000) return { ok: false, error: '额度加成需为 1–1000 的整数百分比' }
    if (bonuses.some((bonus) => bonus.withPlanId === withPlanId)) return { ok: false, error: '同一个计划只能设置一条额度加成' }
    bonuses.push({ withPlanId, percent })
  }
  return { ok: true, value: bonuses }
}

export function parseBenefitInput(body: Record<string, unknown>, durationFallback?: { value: number; unit: EntitlementUnit }): ParseResult<BenefitInput> {
  const kind: RedeemKind = body.kind === 'credits' || body.kind === 'external' ? body.kind : 'plan'
  const planId = kind === 'plan' ? String(body.planId || '').trim() : null
  const credits = kind === 'credits' ? parsePositiveInteger(body.credits) : null
  const duration = parseDuration(body.durationValue ?? durationFallback?.value, body.durationUnit ?? durationFallback?.unit)
  if (!duration) return { ok: false, error: '权益时长需为正整数或 -1，并选择有效周期' }
  if (kind === 'credits' && !credits) return { ok: false, error: 'credits 必须是正整数' }
  if (kind === 'plan' && !planId) return { ok: false, error: '请选择订阅计划' }
  const projectId = kind === 'external' ? String(body.projectId || '').trim() : null
  const externalProduct = kind === 'external' ? String(body.externalProduct || '').trim() : null
  if (kind === 'external') {
    if (!projectId) return { ok: false, error: '请选择负责开通的项目' }
    if (!externalProduct || externalProduct.length > 128 || /\s/.test(externalProduct)) return { ok: false, error: '项目商品标识需为 1–128 个字符，且不含空格' }
    // The project extends its own service period, so it needs a whole number of months.
    if (duration.durationUnit !== 'month' || duration.durationValue <= 0) return { ok: false, error: '项目商品的时长必须是正整数个月' }
  }
  return { ok: true, value: { kind, planId, credits, projectId, externalProduct, ...duration } }
}
