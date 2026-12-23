import { randomBytes, randomUUID } from 'node:crypto'
import { and, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm'
import { afdianItemCount, resolveAfdianOrderGrants, resolveAfdianWebhookOffer, type AfdianOfferMapping } from '@/lib/afadian-benefits'
import { buildReceiptMessage, buildRedemptionMessage, messageDeliveryAction, orderBuyerReference, orderDurationMonths, type AfdianMessageStatus } from '@/lib/afdian-commerce'
import { sendAfdianPrivateMessage } from '@/lib/afdian-messenger'
import { queryAfdianOrder } from '@/lib/afdian-orders'
import { parseAfdianWebhook, type AfdianOrderPayload, type ParsedAfdianWebhook } from '@/lib/afdian-webhook'
import { nextRetryAt, outboxDeduplicationKey } from '@/lib/commerce-events'
import { db } from '@/lib/db'
import {
  account,
  activityLogs,
  buyerReferences,
  externalEffectAttempts,
  orders,
  outboxEvents,
  payments,
  projects,
  providerEvents,
  providerOfferMappings,
  redeemCodes,
  skus,
  subscriptionEvents,
  subscriptions,
  subscriptionPlans,
  user,
} from '@/lib/db/schema'
import { legacyDurationDays, type EntitlementUnit, type RedeemKind } from '@/lib/entitlements'
import { getCommerceQueue } from '#accesshub-platform-bindings'
import { findProjectBuyer, ProjectDisabledError, recordPurchaseCompleted } from '@/lib/project-events'
import { transitionSubscription } from '@/lib/subscription-service'
import { assertNotSuspended, UserSuspendedError } from '@/lib/user-suspension'

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0]

export class CommerceCommandError extends Error {
  readonly retryable: boolean

  constructor(message: string, retryable: boolean) {
    super(message)
    this.name = 'CommerceCommandError'
    this.retryable = retryable
  }
}

export async function recordAfdianProviderEvent(rawPayload: string, parsed: Extract<ParsedAfdianWebhook, { outcome: 'paid' | 'probe' }>) {
  return db.transaction(async (tx) => {
    const now = new Date()
    const [providerEvent] = await tx.insert(providerEvents).values({
      id: randomUUID(),
      providerId: 'psp-afdian',
      externalEventId: parsed.outTradeNo,
      type: 'order.paid',
      rawPayload,
      status: parsed.outcome === 'probe' ? 'ignored' : 'received',
      processedAt: parsed.outcome === 'probe' ? now : null,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: [providerEvents.providerId, providerEvents.externalEventId, providerEvents.type],
      // Not `updatedAt`: a repeated callback is no progress and must not delay a retry.
      set: { rawPayload },
    }).returning({ id: providerEvents.id, status: providerEvents.status })

    if (parsed.outcome === 'probe') return { providerEventId: providerEvent.id, outboxEventId: null, probe: true }

    const deduplicationKey = outboxDeduplicationKey('psp-afdian', parsed.outTradeNo, 'order.paid')
    const [created] = await tx.insert(outboxEvents).values({
      id: randomUUID(),
      aggregateType: 'provider_event',
      aggregateId: providerEvent.id,
      eventType: 'order.fulfillment.requested',
      destination: 'commerce',
      deduplicationKey,
      payload: { type: 'order.fulfillment.requested', providerEventId: providerEvent.id },
    }).onConflictDoNothing({ target: [outboxEvents.destination, outboxEvents.deduplicationKey] }).returning({ id: outboxEvents.id })

    const outboxEvent = created ?? (await tx.select({ id: outboxEvents.id }).from(outboxEvents).where(and(
      eq(outboxEvents.destination, 'commerce'),
      eq(outboxEvents.deduplicationKey, deduplicationKey),
    )).limit(1))[0]
    return { providerEventId: providerEvent.id, outboxEventId: outboxEvent?.id ?? null, probe: false }
  })
}

export async function enqueueSubscriptionPeriod(tx: Transaction, input: { subscriptionId: string; periodEnd: Date }) {
  const periodEnd = input.periodEnd.toISOString()
  const deduplicationKey = outboxDeduplicationKey('subscription', input.subscriptionId, 'period', periodEnd)
  const [created] = await tx.insert(outboxEvents).values({
    id: randomUUID(),
    aggregateType: 'subscription',
    aggregateId: input.subscriptionId,
    eventType: 'subscription.period.scheduled',
    destination: 'commerce',
    deduplicationKey,
    payload: { type: 'subscription.period.scheduled', subscriptionId: input.subscriptionId, periodEnd },
  }).onConflictDoNothing({ target: [outboxEvents.destination, outboxEvents.deduplicationKey] }).returning({ id: outboxEvents.id })
  if (created) return created.id
  const [existing] = await tx.select({ id: outboxEvents.id }).from(outboxEvents).where(and(
    eq(outboxEvents.destination, 'commerce'),
    eq(outboxEvents.deduplicationKey, deduplicationKey),
  )).limit(1)
  return existing?.id ?? null
}

export async function dispatchPendingCommerceEvents(options: { ids?: string[]; limit?: number } = {}) {
  const queue = getCommerceQueue()
  if (!queue) return { available: false, published: 0, failed: 0 }

  const now = new Date()
  const staleClaim = new Date(now.getTime() - 5 * 60_000)
  const candidates = await db.select({ id: outboxEvents.id }).from(outboxEvents).where(and(
    eq(outboxEvents.destination, 'commerce'),
    options.ids?.length ? inArray(outboxEvents.id, options.ids) : undefined,
    lte(outboxEvents.availableAt, now),
    or(
      inArray(outboxEvents.status, ['pending', 'failed']),
      and(eq(outboxEvents.status, 'publishing'), lt(outboxEvents.claimedAt, staleClaim)),
    ),
  )).orderBy(outboxEvents.createdAt).limit(Math.min(Math.max(options.limit ?? 100, 1), 100))

  let published = 0
  let failed = 0
  for (const candidate of candidates) {
    const claimedAt = new Date()
    const [claimed] = await db.update(outboxEvents).set({
      status: 'publishing',
      claimedAt,
      claimedBy: crypto.randomUUID(),
      attemptCount: sql`${outboxEvents.attemptCount} + 1`,
      lastError: null,
      updatedAt: claimedAt,
    }).where(and(
      eq(outboxEvents.id, candidate.id),
      or(
        inArray(outboxEvents.status, ['pending', 'failed']),
        and(eq(outboxEvents.status, 'publishing'), lt(outboxEvents.claimedAt, staleClaim)),
      ),
    )).returning({ id: outboxEvents.id, aggregateId: outboxEvents.aggregateId, payload: outboxEvents.payload, attemptCount: outboxEvents.attemptCount })
    if (!claimed) continue

    await db.update(providerEvents).set({ status: 'queued', queuedAt: claimedAt, nextAttemptAt: null, error: null, updatedAt: claimedAt }).where(and(
      eq(providerEvents.id, claimed.aggregateId),
      inArray(providerEvents.status, ['received', 'failed']),
    ))

    try {
      await queue.send(claimed.payload, { contentType: 'json' })
      const completedAt = new Date()
      await db.transaction(async (tx) => {
        await tx.update(outboxEvents).set({ status: 'published', publishedAt: completedAt, updatedAt: completedAt }).where(eq(outboxEvents.id, claimed.id))
        await tx.update(providerEvents).set({ queuedAt: completedAt, nextAttemptAt: null, error: null, updatedAt: completedAt }).where(and(
          eq(providerEvents.id, claimed.aggregateId),
          eq(providerEvents.status, 'queued'),
        ))
      })
      published += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : 'queue publish failed'
      const retryAt = nextRetryAt(new Date(), claimed.attemptCount)
      await db.update(outboxEvents).set({ status: 'failed', availableAt: retryAt, lastError: message.slice(0, 500), updatedAt: new Date() }).where(eq(outboxEvents.id, claimed.id))
      await db.update(providerEvents).set({ status: 'failed', nextAttemptAt: retryAt, error: message.slice(0, 500), updatedAt: new Date() }).where(and(
        eq(providerEvents.id, claimed.aggregateId),
        inArray(providerEvents.status, ['received', 'queued', 'failed']),
      ))
      failed += 1
    }
  }
  return { available: true, published, failed }
}

function orderIdentity(order: AfdianOrderPayload) {
  const outTradeNo = String(order.out_trade_no || '').trim()
  const afdianPlanId = String(order.plan_id || '').trim()
  const afdianUserId = String(order.user_id || '').trim()
  const months = orderDurationMonths(order.month)
  const skuDetails = Array.isArray(order.sku_detail) ? order.sku_detail as AfdianOrderPayload[] : []
  const skuIds = skuDetails.map((item) => String(item.sku_id || '')).filter(Boolean)
  if (!outTradeNo || !afdianUserId || !months) throw new CommerceCommandError('stored provider event has an invalid paid order', false)
  return { outTradeNo, afdianPlanId, afdianUserId, months, skuDetails, skuIds }
}

// Longer than the whole retry schedule of the order workflow, so the periodic
// retry only takes over once the workflow has given up.
export const ORDER_RETRY_DELAY_MS = 20 * 60_000
export const ORDER_RETRY_WINDOW_MS = 7 * 24 * 60 * 60_000

export type FulfillmentDependencies = { queryOrder?: typeof queryAfdianOrder }

export async function fulfillAfdianProviderEvent(providerEventId: string, dependencies: FulfillmentDependencies = {}) {
  try {
    return await fulfillVerifiedOrder(providerEventId, dependencies.queryOrder ?? queryAfdianOrder)
  } catch (error) {
    const retryable = error instanceof CommerceCommandError ? error.retryable : true
    const message = error instanceof CommerceCommandError ? error.message : 'order fulfillment failed unexpectedly'
    const now = new Date()
    const retryAt = new Date(now.getTime() + ORDER_RETRY_DELAY_MS).toISOString()
    const oldest = new Date(now.getTime() - ORDER_RETRY_WINDOW_MS).toISOString()
    await db.update(providerEvents).set({
      status: 'failed',
      error: message.slice(0, 500),
      nextAttemptAt: retryable ? sql`CASE WHEN ${providerEvents.createdAt} > ${oldest}::timestamp THEN ${retryAt}::timestamp END` : null,
      updatedAt: now,
    }).where(and(eq(providerEvents.id, providerEventId), eq(providerEvents.status, 'processing'))).catch(() => {})
    throw error
  }
}

async function completeFulfilledOrder(executor: typeof db | Transaction, providerEventId: string, order: { id: string; termMonths: number }) {
  const codes = await executor.select({ code: redeemCodes.code }).from(redeemCodes).where(eq(redeemCodes.orderId, order.id))
  const now = new Date()
  await executor.update(providerEvents).set({ status: 'processed', processedAt: now, nextAttemptAt: null, error: null, updatedAt: now }).where(eq(providerEvents.id, providerEventId))
  return { providerEventId, orderId: order.id, duplicate: true, codeCount: codes.length, months: order.termMonths, projectEventIds: [] as string[] }
}

async function fulfillVerifiedOrder(providerEventId: string, queryOrder: typeof queryAfdianOrder) {
  const [providerEvent] = await db.select().from(providerEvents).where(and(
    eq(providerEvents.id, providerEventId),
    eq(providerEvents.providerId, 'psp-afdian'),
  )).limit(1)
  if (!providerEvent) throw new CommerceCommandError('provider event not found', false)

  const parsed = parseAfdianWebhook(providerEvent.rawPayload)
  if (parsed.outcome !== 'paid') throw new CommerceCommandError(`provider event is not a fulfillable order: ${parsed.outcome}`, false)
  const workflowInstanceId = `order-${providerEvent.id}`
  const startedAt = new Date()
  await db.update(providerEvents).set({
    status: 'processing',
    workflowInstanceId,
    processingStartedAt: providerEvent.processingStartedAt ?? startedAt,
    attemptCount: sql`${providerEvents.attemptCount} + 1`,
    error: null,
    updatedAt: startedAt,
  }).where(and(eq(providerEvents.id, providerEvent.id), inArray(providerEvents.status, ['received', 'queued', 'processing', 'workflow_started', 'failed'])))

  const [fulfilledOrder] = await db.select({ id: orders.id, termMonths: orders.termMonths }).from(orders).where(and(
    eq(orders.providerId, 'psp-afdian'),
    eq(orders.externalOrderId, parsed.outTradeNo),
  )).limit(1)
  if (fulfilledOrder) return completeFulfilledOrder(db, providerEvent.id, fulfilledOrder)

  // The callback only says that an order may exist. Who paid, how much and for
  // what is always taken from Afdian's own answer.
  const lookup = await queryOrder(parsed.outTradeNo)
  if (lookup.outcome !== 'paid') throw new CommerceCommandError(lookup.error, true)
  const { order } = lookup.paid
  const identity = orderIdentity(order)
  const amount = String(order.total_amount ?? '').trim()

  const storedMappings = await db.select({
    externalOfferType: providerOfferMappings.externalOfferType,
    externalOfferId: providerOfferMappings.externalOfferId,
    skuId: providerOfferMappings.skuId,
    enabled: providerOfferMappings.enabled,
    codesPerItem: providerOfferMappings.unitsPerItem,
    kind: skus.kind,
    planId: skus.planId,
    credits: skus.credits,
    projectId: skus.projectId,
    externalProduct: skus.externalProduct,
    durationValue: skus.durationValue,
    durationUnit: skus.durationUnit,
  }).from(providerOfferMappings).innerJoin(skus, eq(skus.id, providerOfferMappings.skuId)).where(and(
    eq(providerOfferMappings.providerId, 'psp-afdian'),
    eq(providerOfferMappings.enabled, true),
    eq(skus.active, true),
  ))
  const offerMappings: AfdianOfferMapping[] = storedMappings.map((mapping) => ({
    offerKey: `afdian-${mapping.externalOfferType}:${mapping.externalOfferId}`,
    enabled: mapping.enabled,
    kind: mapping.kind as RedeemKind,
    planId: mapping.planId ?? undefined,
    credits: mapping.credits ?? undefined,
    durationValue: mapping.durationValue,
    durationUnit: mapping.durationUnit as EntitlementUnit,
    codesPerItem: mapping.codesPerItem,
  }))
  const resolution = resolveAfdianWebhookOffer(offerMappings, identity)
  if (resolution.outcome !== 'mapped') {
    const error = resolution.outcome === 'probe' ? 'probe event cannot be fulfilled' : 'no valid Afdian offer mapping for this plan or sku'
    await db.update(providerEvents).set({ status: resolution.outcome === 'probe' ? 'ignored' : 'failed', error, nextAttemptAt: null, processedAt: new Date(), updatedAt: new Date() }).where(eq(providerEvents.id, providerEvent.id))
    throw new CommerceCommandError(error, false)
  }

  const { grants, unmappedSkuIds } = resolveAfdianOrderGrants(offerMappings, identity.afdianPlanId, identity.skuDetails
    .map((item) => ({ skuId: String(item.sku_id || ''), count: afdianItemCount(item.count) })).filter((item) => item.skuId))
  const codeCount = grants.reduce((total, grant) => total + grant.codeCount, 0)
  if (codeCount > 1000) throw new CommerceCommandError('order would generate more than 1000 codes', false)

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${identity.outTradeNo}))`)
    const [existing] = await tx.select({ id: orders.id, termMonths: orders.termMonths }).from(orders).where(and(
      eq(orders.providerId, 'psp-afdian'),
      eq(orders.externalOrderId, identity.outTradeNo),
    )).limit(1)
    if (existing) return completeFulfilledOrder(tx, providerEvent.id, existing)

    const planIds = [...new Set(grants.flatMap(({ benefit }) => benefit.kind === 'plan' ? [benefit.planId!] : []))]
    if (planIds.length) {
      const plans = await tx.select({ id: subscriptionPlans.id }).from(subscriptionPlans).where(inArray(subscriptionPlans.id, planIds))
      if (plans.length !== planIds.length) throw new CommerceCommandError('mapped subscription plan does not exist', false)
    }

    const orderId = randomUUID()
    const codes = grants.flatMap(({ key, benefit, codeCount: count }) => {
      const mapping = storedMappings.find((item) => `afdian-${item.externalOfferType}:${item.externalOfferId}` === key)
      if (!mapping) throw new CommerceCommandError('resolved offer mapping disappeared', true)
      // A plan runs for the months paid. A project product states its own months per item, repeated for each month paid.
      const durationValue = benefit.kind === 'plan' ? identity.months : benefit.kind === 'external' ? benefit.durationValue * identity.months : benefit.durationValue
      const durationUnit = benefit.kind === 'plan' ? 'month' as const : benefit.durationUnit
      return Array.from({ length: count }, () => ({ skuId: mapping.skuId, row: {
        id: randomUUID(),
        code: `AFD-${randomBytes(4).toString('hex').toUpperCase()}-${randomBytes(4).toString('hex').toUpperCase()}`,
        kind: benefit.kind,
        planId: benefit.kind === 'plan' ? benefit.planId! : null,
        credits: benefit.kind === 'credits' ? benefit.credits! : null,
        durationDays: legacyDurationDays(durationValue, durationUnit),
        durationValue,
        durationUnit,
        orderId,
        subscriptionId: benefit.kind === 'plan' ? randomUUID() : null,
        skuId: mapping.skuId,
        projectId: mapping.projectId,
        externalProduct: mapping.externalProduct,
      } }))
    })
    const values = codes.map((code) => code.row)
    const [linkedAccount] = await tx.select({ userId: account.userId }).from(account).where(and(
      eq(account.providerId, 'afdian'),
      eq(account.accountId, identity.afdianUserId),
    )).limit(1)
    // Only who started it comes from the reference. What was bought and paid is Afdian's answer.
    const reference = orderBuyerReference(order)
    const [started] = reference ? await tx.select({ userId: buyerReferences.userId }).from(buyerReferences).where(eq(buyerReferences.reference, reference)).limit(1) : []
    const userId = linkedAccount?.userId ?? null
    await tx.insert(orders).values({
      id: orderId,
      providerId: 'psp-afdian',
      externalOrderId: identity.outTradeNo,
      externalCustomerId: identity.afdianUserId,
      externalOfferId: identity.afdianPlanId,
      externalOfferTitle: String(order.plan_title || order.title || '').trim(),
      userId,
      startedBy: started?.userId ?? null,
      skuId: codes[0].skuId,
      status: 'paid',
      termMonths: identity.months,
      amount,
      currency: 'CNY',
      deliveryStatus: 'pending',
    })
    await tx.insert(payments).values({ id: randomUUID(), orderId, providerId: 'psp-afdian', externalPaymentId: identity.outTradeNo, status: 'succeeded', amount, currency: 'CNY', paidAt: new Date() })
    const planCodes = codes.flatMap(({ skuId, row }) => row.subscriptionId && row.planId ? [{ id: row.subscriptionId, planId: row.planId, skuId }] : [])
    if (planCodes.length) {
      await tx.insert(subscriptions).values(planCodes.map((item) => ({ ...item, userId, providerId: 'psp-afdian', status: 'pending_activation' })))
      await tx.insert(subscriptionEvents).values(planCodes.map((item) => ({ id: randomUUID(), subscriptionId: item.id, type: 'payment_confirmed', toStatus: 'pending_activation', providerEventId: providerEvent.id, detail: `order:${orderId}` })))
    }
    // Codes reference both the order and their subscription, so they go last.
    await tx.insert(redeemCodes).values(values)
    // An Afdian account that belongs to somebody else here is the better witness of who paid.
    const buyerId = started && (!userId || userId === started.userId) ? started.userId : null
    const projectEventIds = buyerId ? await redeemForBuyer(tx, buyerId, orderId, values) : []
    // Unused codes show in the owner's order list, so the order changes hands only when none is left.
    if (projectEventIds.length === values.length) await tx.update(orders).set({ userId: buyerId }).where(eq(orders.id, orderId))
    const completedAt = new Date()
    await tx.update(providerEvents).set({ status: 'processed', processedAt: completedAt, nextAttemptAt: null, error: null, updatedAt: completedAt }).where(eq(providerEvents.id, providerEvent.id))
    await tx.insert(activityLogs).values({ id: randomUUID(), action: 'order.received', resourceType: 'order', resourceId: orderId, detail: `afdian:${identity.outTradeNo}${unmappedSkuIds.length ? `；未配置映射、未发放的 SKU：${unmappedSkuIds.join('、')}` : ''}` })
    return { providerEventId, orderId, duplicate: false, codeCount: values.length, months: identity.months, projectEventIds }
  })
}

/**
 * Redeems the project products of an order for the user who started it here. When that is not
 * possible now, the codes stay unused and are sent to the buyer like those of any other order.
 */
async function redeemForBuyer(tx: Transaction, userId: string, orderId: string, codes: Array<{ id: string; kind: string; skuId: string; projectId: string | null; externalProduct: string | null; durationValue: number }>) {
  const products = codes.filter((code) => code.kind === 'external')
  if (!products.length) return []
  try {
    // A savepoint: a refusal must not undo the order itself.
    return await tx.transaction(async (inner) => {
      await assertNotSuspended(inner, userId)
      const buyer = await findProjectBuyer(inner, userId)
      if (!buyer) return []
      const events: string[] = []
      const now = new Date()
      for (const code of products) {
        const event = await recordPurchaseCompleted(inner, { grantId: code.id, skuId: code.skuId, projectId: code.projectId!, product: code.externalProduct!, orderId, months: code.durationValue, buyer })
        await inner.update(redeemCodes).set({ redeemedAt: now, redeemedBy: userId }).where(eq(redeemCodes.id, code.id))
        await inner.insert(activityLogs).values({ id: randomUUID(), actorId: userId, action: 'code.redeemed', resourceType: 'redeem_code', resourceId: code.id, detail: `project:${event.projectCode}:${code.externalProduct}` })
        events.push(event.id)
      }
      return events
    })
  } catch (error) {
    if (error instanceof UserSuspendedError || error instanceof ProjectDisabledError) return []
    throw error
  }
}

export async function deliverAfdianProviderEvent(providerEventId: string) {
  const [providerEvent] = await db.select({ externalOrderId: providerEvents.externalEventId }).from(providerEvents).where(and(
    eq(providerEvents.id, providerEventId),
    eq(providerEvents.providerId, 'psp-afdian'),
  )).limit(1)
  if (!providerEvent) throw new CommerceCommandError('provider event not found', false)
  const [order] = await db.select().from(orders).where(and(
    eq(orders.providerId, 'psp-afdian'),
    eq(orders.externalOrderId, providerEvent.externalOrderId),
  )).limit(1)
  if (!order) throw new CommerceCommandError('fulfilled order not found', true)
  const codes = await db.select({ code: redeemCodes.code, durationValue: redeemCodes.durationValue, durationUnit: redeemCodes.durationUnit }).from(redeemCodes).where(and(eq(redeemCodes.orderId, order.id), isNull(redeemCodes.redeemedAt)))
  const credited = order.startedBy ? await db.select({ project: projects.name, name: skus.name, months: redeemCodes.durationValue, email: user.email }).from(redeemCodes)
    .innerJoin(projects, eq(projects.id, redeemCodes.projectId)).innerJoin(skus, eq(skus.id, redeemCodes.skuId)).innerJoin(user, eq(user.id, redeemCodes.redeemedBy))
    .where(and(eq(redeemCodes.orderId, order.id), eq(redeemCodes.redeemedBy, order.startedBy))) : []
  if (!codes.length && !credited.length) {
    // Redeemed before the message went out: nothing to send, and nothing to pick up again.
    await db.update(orders).set({ deliveryStatus: 'not_requested', updatedAt: new Date() }).where(and(eq(orders.id, order.id), inArray(orders.deliveryStatus, ['pending', 'failed'])))
    return { outcome: 'not_requested' as const, orderId: order.id }
  }
  if (!order.externalCustomerId) throw new CommerceCommandError('order has no Afdian recipient', false)

  const idempotencyKey = `afdian-order-message:${order.id}`
  const claim = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${order.id}))`)
    const [currentOrder] = await tx.select().from(orders).where(eq(orders.id, order.id)).limit(1)
    const status = currentOrder?.deliveryStatus as AfdianMessageStatus | undefined
    const action = messageDeliveryAction(status)
    if (action === 'complete') return { send: false as const, outcome: status ?? 'sent' }
    const [effect] = await tx.select().from(externalEffectAttempts).where(and(
      eq(externalEffectAttempts.effectType, 'afdian.private_message'),
      eq(externalEffectAttempts.idempotencyKey, idempotencyKey),
    )).limit(1)
    if (action === 'hold' || effect?.status === 'unknown') return { send: false as const, outcome: 'unknown' as const }
    if (action === 'mark_unknown' || effect?.status === 'claimed') {
      const message = '上一次私信发送结果未知，已停止自动重试'
      await tx.update(orders).set({ deliveryStatus: 'unknown', deliveryLastError: message, updatedAt: new Date() }).where(eq(orders.id, order.id))
      if (effect) await tx.update(externalEffectAttempts).set({ status: 'unknown', completedAt: new Date(), lastError: message, updatedAt: new Date() }).where(eq(externalEffectAttempts.id, effect.id))
      return { send: false as const, outcome: 'unknown' as const }
    }
    if (effect?.status === 'succeeded') {
      await tx.update(orders).set({ deliveryStatus: 'sent', deliveredAt: effect.completedAt, deliveryLastError: null, updatedAt: new Date() }).where(eq(orders.id, order.id))
      return { send: false as const, outcome: 'sent' as const }
    }

    const attemptedAt = new Date()
    let effectId: string
    if (effect) {
      effectId = effect.id
      await tx.update(externalEffectAttempts).set({ status: 'claimed', attemptCount: sql`${externalEffectAttempts.attemptCount} + 1`, claimedAt: attemptedAt, completedAt: null, nextAttemptAt: null, lastError: null, updatedAt: attemptedAt }).where(eq(externalEffectAttempts.id, effect.id))
    } else {
      effectId = randomUUID()
      await tx.insert(externalEffectAttempts).values({ id: effectId, providerEventId, orderId: order.id, effectType: 'afdian.private_message', idempotencyKey, target: order.externalCustomerId!, requestPayload: { codeCount: codes.length, months: order.termMonths } })
    }
    await tx.update(orders).set({ deliveryStatus: 'sending', deliveryAttempts: sql`${orders.deliveryAttempts} + 1`, deliveryAttemptedAt: attemptedAt, deliveryLastError: null, updatedAt: attemptedAt }).where(eq(orders.id, order.id))
    return { send: true as const, effectId }
  })
  if (!claim.send) return { outcome: claim.outcome, orderId: order.id }

  const siteUrl = process.env.BETTER_AUTH_URL || 'https://l2cl.link'
  const result = await sendAfdianPrivateMessage(order.externalCustomerId, [
    ...(credited.length ? [buildReceiptMessage({ items: credited, email: credited[0].email })] : []),
    ...(codes.length ? [buildRedemptionMessage({ codes, siteUrl })] : []),
  ].join('\n\n---\n\n'))
  const completedAt = new Date()
  if (result.outcome === 'sent') {
    await db.transaction(async (tx) => {
      await tx.update(externalEffectAttempts).set({ status: 'succeeded', completedAt, responsePayload: { outcome: 'sent' }, lastError: null, updatedAt: completedAt }).where(eq(externalEffectAttempts.id, claim.effectId))
      await tx.update(orders).set({ deliveryStatus: 'sent', deliveredAt: completedAt, deliveryLastError: null, updatedAt: completedAt }).where(eq(orders.id, order.id))
    })
    return { outcome: 'sent' as const, orderId: order.id }
  }

  const retryAt = result.outcome === 'failed' ? nextRetryAt(completedAt, Math.max(1, order.deliveryAttempts + 1), { baseDelayMs: 30_000 }) : null
  await db.transaction(async (tx) => {
    await tx.update(externalEffectAttempts).set({ status: result.outcome, completedAt, nextAttemptAt: retryAt, responsePayload: { outcome: result.outcome }, lastError: result.error.slice(0, 500), updatedAt: completedAt }).where(eq(externalEffectAttempts.id, claim.effectId))
    await tx.update(orders).set({ deliveryStatus: result.outcome, deliveryLastError: result.error.slice(0, 500), updatedAt: completedAt }).where(eq(orders.id, order.id))
  })
  return { outcome: result.outcome, orderId: order.id, error: result.error }
}

export async function reconcileUnknownAfdianDelivery(input: {
  orderId: string
  actorId: string
  decision: 'confirmed_sent' | 'confirmed_not_sent'
}) {
  const [target] = await db.select({
    id: orders.id,
    providerId: orders.providerId,
    externalOrderId: orders.externalOrderId,
    deliveryStatus: orders.deliveryStatus,
    deliveredAt: orders.deliveredAt,
    providerEventId: providerEvents.id,
  }).from(orders).leftJoin(providerEvents, and(
    eq(providerEvents.providerId, orders.providerId),
    eq(providerEvents.externalEventId, orders.externalOrderId),
  )).where(eq(orders.id, input.orderId)).limit(1)
  if (!target) throw new CommerceCommandError('订单不存在', false)
  if (target.providerId !== 'psp-afdian') throw new CommerceCommandError('该订单不支持爱发电私信核对', false)
  if (target.deliveryStatus !== 'unknown') throw new CommerceCommandError('订单当前不需要人工核对', false)
  if (!target.providerEventId) throw new CommerceCommandError('订单缺少关联的支付事件', false)

  const decidedAt = new Date()
  if (input.decision === 'confirmed_sent') {
    await db.transaction(async (tx) => {
      const [claimedOrder] = await tx.update(orders).set({
        deliveryStatus: 'sent',
        deliveredAt: target.deliveredAt ?? decidedAt,
        deliveryLastError: null,
        updatedAt: decidedAt,
      }).where(and(eq(orders.id, target.id), eq(orders.deliveryStatus, 'unknown'))).returning({ id: orders.id })
      if (!claimedOrder) throw new CommerceCommandError('订单已被其他操作处理，请刷新后重试', false)
      await tx.update(externalEffectAttempts).set({
        status: 'succeeded',
        completedAt: decidedAt,
        nextAttemptAt: null,
        responsePayload: { outcome: 'sent', reconciledBy: input.actorId },
        lastError: null,
        updatedAt: decidedAt,
      }).where(and(
        eq(externalEffectAttempts.orderId, target.id),
        eq(externalEffectAttempts.effectType, 'afdian.private_message'),
      ))
      await tx.insert(activityLogs).values({
        id: randomUUID(),
        actorId: input.actorId,
        action: 'order.delivery_reconciled_sent',
        resourceType: 'order',
        resourceId: target.id,
        detail: '管理员已在爱发电侧确认私信送达',
      })
    })
    return { outcome: 'sent' as const, orderId: target.id }
  }

  await db.transaction(async (tx) => {
    const [claimedOrder] = await tx.update(orders).set({
      deliveryStatus: 'failed',
      deliveryLastError: '管理员已确认上一次私信未送达，正在人工重试',
      updatedAt: decidedAt,
    }).where(and(eq(orders.id, target.id), eq(orders.deliveryStatus, 'unknown'))).returning({ id: orders.id })
    if (!claimedOrder) throw new CommerceCommandError('订单已被其他操作处理，请刷新后重试', false)
    await tx.update(externalEffectAttempts).set({
      status: 'failed',
      completedAt: decidedAt,
      nextAttemptAt: decidedAt,
      responsePayload: { outcome: 'failed', reconciledBy: input.actorId },
      lastError: '管理员已确认上一次私信未送达',
      updatedAt: decidedAt,
    }).where(and(
      eq(externalEffectAttempts.orderId, target.id),
      eq(externalEffectAttempts.effectType, 'afdian.private_message'),
    ))
    await tx.insert(activityLogs).values({
      id: randomUUID(),
      actorId: input.actorId,
      action: 'order.delivery_reconciled_retry',
      resourceType: 'order',
      resourceId: target.id,
      detail: '管理员已确认上一次私信未送达并发起重试',
    })
  })
  return deliverAfdianProviderEvent(target.providerEventId)
}

export async function reconcileSubscriptionPeriod(subscriptionId: string, expectedPeriodEnd: string) {
  const expected = new Date(expectedPeriodEnd)
  if (!Number.isFinite(expected.getTime())) throw new CommerceCommandError('invalid expectedPeriodEnd', false)
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${subscriptionId}))`)
    const [subscription] = await tx.select().from(subscriptions).where(eq(subscriptions.id, subscriptionId)).limit(1)
    if (!subscription) throw new CommerceCommandError('subscription not found', false)
    if (subscription.status === 'canceled' || subscription.status === 'expired') return { outcome: 'already_terminal' as const }
    if (!subscription.currentPeriodEnd || subscription.currentPeriodEnd.getTime() !== expected.getTime()) return { outcome: 'period_changed' as const }
    if (subscription.currentPeriodEnd > new Date()) return { outcome: 'not_due' as const }
    await transitionSubscription(tx, { subscriptionId, toStatus: 'expired', eventType: 'period_ended', detail: `workflow expected:${expected.toISOString()}` })
    return { outcome: 'expired' as const }
  })
}
