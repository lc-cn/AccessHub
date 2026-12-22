import type { EntitlementUnit, RedeemKind } from '@/lib/entitlements'

export type MappedEntitlement = {
  kind: RedeemKind
  planId?: string
  credits?: number
  durationValue: number
  durationUnit: EntitlementUnit
  codesPerItem: number
}

export type AfdianOfferMapping = MappedEntitlement & { offerKey: string; enabled: boolean }

type AfdianOrderIdentity = {
  outTradeNo: string
  afdianPlanId: string
  skuIds: string[]
}

// Afdian uses the order from its public webhook documentation when validating
// a callback URL. It is a connectivity probe, not an order owned by the creator.
const AFDIAN_WEBHOOK_PROBE = {
  outTradeNo: '202106232138371083454010626',
  planId: 'a45353328af911eb973052540025c377',
} as const

export function resolveAfdianOffer(mappings: AfdianOfferMapping[], afdianPlanId: string, skuIds: string[]) {
  const config = new Map(mappings.filter((mapping) => mapping.enabled).map((mapping) => [mapping.offerKey, mapping]))
  const key = skuIds.map((id) => `afdian-sku:${id}`).find((candidate) => config.has(candidate)) ?? (config.has(`afdian-plan:${afdianPlanId}`) ? `afdian-plan:${afdianPlanId}` : '')
  if (!key) return null
  const { offerKey: _, enabled: __, ...benefit } = config.get(key)!
  return { key, benefit }
}

export type AfdianOrderItem = { skuId: string; count: number }

/**
 * Splits a paid order into one grant per purchased product, so each product's
 * quantity applies only to its own benefit. Products without a mapping are
 * returned separately. The order's plan mapping applies when no product maps.
 */
export function resolveAfdianOrderGrants(mappings: AfdianOfferMapping[], afdianPlanId: string, items: AfdianOrderItem[]) {
  const quantities = new Map<string, number>()
  for (const item of items) quantities.set(item.skuId, (quantities.get(item.skuId) ?? 0) + item.count)
  const grants: Array<{ key: string; benefit: MappedEntitlement; codeCount: number }> = []
  const unmappedSkuIds: string[] = []
  for (const [skuId, count] of quantities) {
    const key = `afdian-sku:${skuId}`
    const mapping = mappings.find((item) => item.enabled && item.offerKey === key)
    if (!mapping) { unmappedSkuIds.push(skuId); continue }
    const { offerKey: _, enabled: __, ...benefit } = mapping
    grants.push({ key, benefit, codeCount: count * benefit.codesPerItem })
  }
  if (!grants.length) {
    const plan = resolveAfdianOffer(mappings, afdianPlanId, [])
    const count = [...quantities.values()].reduce((total, value) => total + value, 0) || 1
    if (plan) return { grants: [{ ...plan, codeCount: count * plan.benefit.codesPerItem }], unmappedSkuIds: [] }
  }
  return { grants, unmappedSkuIds }
}

/** Afdian sends a positive item count; anything else is treated as a single item rather than multiplied. */
export function afdianItemCount(value: unknown) {
  const count = Number(value)
  return Number.isSafeInteger(count) && count > 0 ? count : 1
}

export function resolveAfdianWebhookOffer(mappings: AfdianOfferMapping[], order: AfdianOrderIdentity) {
  const resolved = resolveAfdianOffer(mappings, order.afdianPlanId, order.skuIds)
  if (resolved) return { outcome: 'mapped' as const, resolved }

  const isProbe = order.outTradeNo === AFDIAN_WEBHOOK_PROBE.outTradeNo
    && order.afdianPlanId === AFDIAN_WEBHOOK_PROBE.planId
  return isProbe ? { outcome: 'probe' as const } : { outcome: 'unmapped' as const }
}
