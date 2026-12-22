import assert from 'node:assert/strict'
import test from 'node:test'
import { afdianItemCount, resolveAfdianOrderGrants, resolveAfdianWebhookOffer, type AfdianOfferMapping } from './afadian-benefits.ts'

const mappings: AfdianOfferMapping[] = [{
  offerKey: 'afdian-plan:real-plan',
  enabled: true,
  kind: 'credits',
  credits: 5_000,
  durationValue: -1,
  durationUnit: 'month',
  codesPerItem: 1,
}]

test('accepts the official Afdian webhook connectivity probe', () => {
  const result = resolveAfdianWebhookOffer(mappings, {
    outTradeNo: '202106232138371083454010626',
    afdianPlanId: 'a45353328af911eb973052540025c377',
    skuIds: [
      '2172ea4e3a2311edbcaa52540025c377',
      '2172ea4e3a2311edbcaa52540025c378',
    ],
  })

  assert.deepEqual(result, { outcome: 'probe' })
})

test('keeps unknown real orders retryable', () => {
  const result = resolveAfdianWebhookOffer(mappings, {
    outTradeNo: 'real-order',
    afdianPlanId: 'a45353328af911eb973052540025c377',
    skuIds: [],
  })

  assert.deepEqual(result, { outcome: 'unmapped' })
})

test('continues resolving configured mappings', () => {
  const result = resolveAfdianWebhookOffer(mappings, {
    outTradeNo: 'real-order',
    afdianPlanId: 'real-plan',
    skuIds: [],
  })

  assert.equal(result.outcome, 'mapped')
  if (result.outcome === 'mapped') assert.equal(result.resolved.key, 'afdian-plan:real-plan')
})

const productMappings: AfdianOfferMapping[] = [
  { offerKey: 'afdian-sku:premium', enabled: true, kind: 'plan', planId: 'pro', durationValue: 1, durationUnit: 'month', codesPerItem: 1 },
  { offerKey: 'afdian-sku:sticker', enabled: true, kind: 'credits', credits: 10, durationValue: -1, durationUnit: 'month', codesPerItem: 2 },
  { offerKey: 'afdian-sku:disabled', enabled: false, kind: 'credits', credits: 99, durationValue: -1, durationUnit: 'month', codesPerItem: 1 },
  { offerKey: 'afdian-plan:base', enabled: true, kind: 'credits', credits: 5, durationValue: -1, durationUnit: 'month', codesPerItem: 3 },
]

test('each product in an order grants its own benefit in its own quantity', () => {
  const { grants, unmappedSkuIds } = resolveAfdianOrderGrants(productMappings, 'base', [
    { skuId: 'premium', count: 1 }, { skuId: 'sticker', count: 9 }, { skuId: 'disabled', count: 4 },
  ])
  assert.deepEqual(grants.map((grant) => [grant.key, grant.codeCount]), [['afdian-sku:premium', 1], ['afdian-sku:sticker', 18]])
  assert.deepEqual(unmappedSkuIds, ['disabled'])
})

test('the plan mapping applies when no product is mapped', () => {
  assert.deepEqual(resolveAfdianOrderGrants(productMappings, 'base', []).grants.map((grant) => [grant.key, grant.codeCount]), [['afdian-plan:base', 3]])
  assert.deepEqual(resolveAfdianOrderGrants(productMappings, 'base', [{ skuId: 'variant', count: 2 }]).grants.map((grant) => [grant.key, grant.codeCount]), [['afdian-plan:base', 6]])
  assert.deepEqual(resolveAfdianOrderGrants(productMappings, 'unknown', []).grants, [])
})

test('an unusable item count grants a single item', () => {
  assert.deepEqual([3, '2', undefined, 0, -5, 1.5, 'x'].map(afdianItemCount), [3, 2, 1, 1, 1, 1, 1])
})
