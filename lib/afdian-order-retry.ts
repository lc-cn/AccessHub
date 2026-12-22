import { and, eq, exists, gt, inArray, isNotNull, lt, lte, or } from 'drizzle-orm'
import { recordActivity } from '@/lib/activity-log'
import { CommerceCommandError, deliverAfdianProviderEvent, fulfillAfdianProviderEvent, ORDER_RETRY_DELAY_MS, ORDER_RETRY_WINDOW_MS, type FulfillmentDependencies } from '@/lib/commerce-orchestration'
import { db } from '@/lib/db'
import { orders, providerEvents, redeemCodes } from '@/lib/db/schema'

const MAX_DELIVERY_ATTEMPTS = 20

/**
 * Takes over paid orders whose workflow gave up or was interrupted. Every row
 * is claimed first, because two senders of one message would mark it unknown.
 */
export async function retryFailedAfdianOrders(dependencies: FulfillmentDependencies = {}, limit = 5) {
  const now = new Date()
  const [orderIds, messageIds] = await Promise.all([claimOrders(now, limit), claimMessages(now, limit), giveUpInterruptedMessages(now)])
  const outcomes = await Promise.all([
    ...orderIds.map((id) => settle(async () => {
      await fulfillAfdianProviderEvent(id, dependencies)
      return deliverAfdianProviderEvent(id)
    })),
    ...messageIds.map((id) => settle(() => deliverAfdianProviderEvent(id))),
  ])
  const completed = outcomes.filter(Boolean).length
  return { completed, failed: outcomes.length - completed }
}

/** Runs one order again at an administrator's request, without any age limit. */
export async function retryAfdianOrder(input: { providerEventId: string; actorId: string }, dependencies: FulfillmentDependencies = {}) {
  const now = new Date()
  const [claimed] = await db.update(providerEvents).set({ updatedAt: now }).where(and(
    eq(providerEvents.id, input.providerEventId),
    eq(providerEvents.providerId, 'psp-afdian'),
    inArray(providerEvents.status, ['received', 'queued', 'processing', 'workflow_started', 'failed']),
    // An order that changed a moment ago is still being worked on.
    lt(providerEvents.updatedAt, new Date(now.getTime() - 10 * 60_000)),
  )).returning({ id: providerEvents.id })
  if (!claimed) throw new CommerceCommandError('订单已处理完成，或刚刚处理过。请刷新查看状态，10 分钟后再试', false)
  await recordActivity({ actorId: input.actorId, action: 'order.retried', resourceType: 'provider_event', resourceId: claimed.id })
  await fulfillAfdianProviderEvent(claimed.id, dependencies)
  return deliverAfdianProviderEvent(claimed.id)
}

async function claimOrders(now: Date, limit: number) {
  const idleSince = new Date(now.getTime() - ORDER_RETRY_DELAY_MS)
  const due = and(
    eq(providerEvents.providerId, 'psp-afdian'),
    or(
      and(eq(providerEvents.status, 'failed'), isNotNull(providerEvents.workflowInstanceId), lte(providerEvents.nextAttemptAt, now)),
      // The process died midway, or an earlier version failed without saying so.
      and(eq(providerEvents.status, 'processing'), lt(providerEvents.updatedAt, idleSince), gt(providerEvents.createdAt, new Date(now.getTime() - ORDER_RETRY_WINDOW_MS))),
    ),
  )
  const candidates = await db.select({ id: providerEvents.id }).from(providerEvents).where(due).orderBy(providerEvents.updatedAt).limit(limit)
  if (!candidates.length) return []
  const claimed = await db.update(providerEvents).set({ nextAttemptAt: new Date(now.getTime() + ORDER_RETRY_DELAY_MS), updatedAt: now })
    .where(and(inArray(providerEvents.id, candidates.map((item) => item.id)), due)).returning({ id: providerEvents.id })
  return claimed.map((item) => item.id)
}

/** Fulfilled orders whose message was never sent or definitely failed; `unknown` stays with an administrator. */
async function claimMessages(now: Date, limit: number) {
  const due = and(
    eq(orders.providerId, 'psp-afdian'),
    inArray(orders.deliveryStatus, ['pending', 'failed']),
    lt(orders.deliveryAttempts, MAX_DELIVERY_ATTEMPTS),
    lt(orders.updatedAt, new Date(now.getTime() - ORDER_RETRY_DELAY_MS)),
    gt(orders.createdAt, new Date(now.getTime() - ORDER_RETRY_WINDOW_MS)),
    exists(db.select({ id: redeemCodes.id }).from(redeemCodes).where(eq(redeemCodes.orderId, orders.id))),
  )
  const candidates = await db.select({ orderId: orders.id, eventId: providerEvents.id }).from(orders)
    .innerJoin(providerEvents, and(eq(providerEvents.providerId, 'psp-afdian'), eq(providerEvents.externalEventId, orders.externalOrderId), eq(providerEvents.status, 'processed')))
    .where(due).orderBy(orders.updatedAt).limit(limit)
  if (!candidates.length) return []
  const claimed = await db.update(orders).set({ updatedAt: now }).where(and(inArray(orders.id, candidates.map((item) => item.orderId)), due)).returning({ id: orders.id })
  const claimedIds = new Set(claimed.map((item) => item.id))
  return candidates.filter((item) => claimedIds.has(item.orderId)).map((item) => item.eventId)
}

/** A process that died while sending leaves no result, so an administrator has to check the conversation. */
async function giveUpInterruptedMessages(now: Date) {
  await db.update(orders).set({ deliveryStatus: 'unknown', deliveryLastError: '私信发送过程中断，结果未知', updatedAt: now }).where(and(
    eq(orders.providerId, 'psp-afdian'),
    eq(orders.deliveryStatus, 'sending'),
    lt(orders.updatedAt, new Date(now.getTime() - ORDER_RETRY_DELAY_MS)),
  ))
}

/** Whether the buyer has the codes, or needs none. The cause of a failure is stored with the order. */
async function settle(run: () => ReturnType<typeof deliverAfdianProviderEvent>) {
  try {
    const { outcome } = await run()
    return outcome === 'sent' || outcome === 'not_requested'
  } catch {
    return false
  }
}
