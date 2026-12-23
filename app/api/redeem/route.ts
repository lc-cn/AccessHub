import { after, NextResponse } from 'next/server'
import { eq, and, gt, isNull, or } from 'drizzle-orm'
import { randomUUID } from 'crypto'
import { auth } from '@/lib/auth'
import { planLabel } from '@/lib/plan-tier'
import { db } from '@/lib/db'
import { activityLogs, creditGrants, creditTransactions, orders, planEntitlements, projects, redeemCodes, subscriptionEvents, subscriptionPlans, subscriptions } from '@/lib/db/schema'
import { headers } from 'next/headers'
import { normalizeRedeemCode } from '@/lib/redeem-code'
import { accountChanged } from '@/lib/redeem-preview'
import { limitRedeemMisses } from '@/lib/redeem-attempts'
import { assertNotSuspended, UserSuspendedError } from '@/lib/user-suspension'
import { entitlementExpiresAt, type EntitlementUnit } from '@/lib/entitlements'
import { transitionSubscription } from '@/lib/subscription-service'
import { dispatchProjectEvents, findProjectBuyer, ProjectDisabledError, recordPurchaseCompleted } from '@/lib/project-events'
import { dispatchPendingCommerceEvents, enqueueSubscriptionPeriod } from '@/lib/commerce-orchestration'

class RedemptionRejected extends Error {}

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user) return NextResponse.json({ error: '请先登录' }, { status: 401 })
  const body = await request.json().catch(() => ({}))
  const code = normalizeRedeemCode(body.code)
  if (!code) return NextResponse.json({ error: '请输入兑换码' }, { status: 400 })
  if (accountChanged(body.accountId, session.user.id)) return NextResponse.json({ error: '登录的账号已经变了，请重新确认要兑换到哪个账号。兑换码没有被使用。', code: 'account_changed' }, { status: 409 })
  const attempt = await limitRedeemMisses(session.user.id)
  if (!attempt.ok) return attempt.response
  const now = new Date()
  const redemption = db.transaction(async (tx) => {
    await assertNotSuspended(tx, session.user.id)
    const [item] = await tx
      .update(redeemCodes)
      .set({ redeemedAt: now, redeemedBy: session.user.id })
      .where(and(eq(redeemCodes.code, code), isNull(redeemCodes.redeemedAt), or(isNull(redeemCodes.expiresAt), gt(redeemCodes.expiresAt, now))))
      .returning({ id: redeemCodes.id, kind: redeemCodes.kind, planId: redeemCodes.planId, credits: redeemCodes.credits, durationValue: redeemCodes.durationValue, durationUnit: redeemCodes.durationUnit, orderId: redeemCodes.orderId, subscriptionId: redeemCodes.subscriptionId, skuId: redeemCodes.skuId, projectId: redeemCodes.projectId, externalProduct: redeemCodes.externalProduct })
    if (!item) return { status: 400, body: { error: '兑换码无效、已核销或已过期' }, outboxEventId: null }

    if (item.kind === 'external') {
      if (!item.skuId || !item.projectId || !item.externalProduct) throw new Error('external redeem code has no product')
      const buyer = await findProjectBuyer(tx, session.user.id)
      // Throwing rolls the claim back, so the code can still be used after linking.
      if (!buyer) throw new RedemptionRejected('此商品需要关联 ProfileHub 账号，请用 ProfileHub 重新登录后再兑换。')
      const event = await recordPurchaseCompleted(tx, { grantId: item.id, skuId: item.skuId, projectId: item.projectId, product: item.externalProduct, orderId: item.orderId, months: item.durationValue, buyer })
      if (item.orderId) await tx.update(orders).set({ userId: session.user.id, updatedAt: now }).where(and(eq(orders.id, item.orderId), isNull(orders.userId)))
      await tx.insert(activityLogs).values({ id: randomUUID(), actorId: session.user.id, action: 'code.redeemed', resourceType: 'redeem_code', resourceId: item.id, detail: `project:${event.projectCode}:${item.externalProduct}` })
      return { status: 200, body: { ok: true, kind: 'external', project: event.projectName, siteUrl: event.siteUrl, months: item.durationValue }, outboxEventId: null, projectEventId: event.id }
    }

    const expiresAt = entitlementExpiresAt(now, item.durationValue, item.durationUnit as EntitlementUnit)
    if (item.kind === 'credits') {
      if (!item.credits) throw new Error('credits redeem code has no credits')
      const grantId = randomUUID()
      await tx.insert(creditGrants).values({ id: grantId, userId: session.user.id, credits: item.credits, remainingCredits: item.credits, expiresAt, source: 'redeem', redeemCodeId: item.id })
      await tx.insert(creditTransactions).values({ id: randomUUID(), userId: session.user.id, creditGrantId: grantId, delta: item.credits, balanceAfter: item.credits, reason: 'redeem', referenceId: item.id })
      await tx.insert(activityLogs).values({ id: randomUUID(), actorId: session.user.id, action: 'code.redeemed', resourceType: 'redeem_code', resourceId: item.id, detail: `${item.credits} credits` })
      return { status: 200, body: { ok: true, kind: 'credits', credits: item.credits, expiresAt: expiresAt?.toISOString() ?? null }, outboxEventId: null }
    }

    if (!item.planId) throw new Error('plan redeem code has no subscription plan')
    const subscriptionId = item.subscriptionId || randomUUID()
    if (item.subscriptionId) {
      await transitionSubscription(tx, { subscriptionId, toStatus: 'active', eventType: 'activated_by_redemption', userId: session.user.id, periodStart: now, periodEnd: expiresAt, actorId: session.user.id })
    } else {
      await tx.insert(subscriptions).values({ id: subscriptionId, userId: session.user.id, planId: item.planId, status: 'active', currentPeriodStart: now, currentPeriodEnd: expiresAt })
      await tx.insert(subscriptionEvents).values({ id: randomUUID(), subscriptionId, type: 'created_by_redemption', toStatus: 'active' })
      await tx.insert(planEntitlements).values({ id: randomUUID(), userId: session.user.id, planId: item.planId, subscriptionId, startsAt: now, expiresAt, source: 'subscription' })
    }
    if (item.orderId) await tx.update(orders).set({ userId: session.user.id, updatedAt: now }).where(and(eq(orders.id, item.orderId), isNull(orders.userId)))
    const outboxEventId = expiresAt ? await enqueueSubscriptionPeriod(tx, { subscriptionId, periodEnd: expiresAt }) : null
    await tx.insert(activityLogs).values({ id: randomUUID(), actorId: session.user.id, action: 'code.redeemed', resourceType: 'redeem_code', resourceId: item.id, detail: `plan:${item.planId}` })
    const [plan] = await tx.select({ name: subscriptionPlans.name, projectName: projects.name }).from(subscriptionPlans).leftJoin(projects, eq(projects.id, subscriptionPlans.projectId)).where(eq(subscriptionPlans.id, item.planId)).limit(1)
    return { status: 200, body: { ok: true, kind: 'plan', plan: plan && planLabel(plan.name, plan.projectName), expiresAt: expiresAt?.toISOString() ?? null }, outboxEventId }
  })
  let result: Awaited<typeof redemption>
  try { result = await redemption } catch (error) {
    await attempt.release()
    if (error instanceof RedemptionRejected) return NextResponse.json({ error: error.message, code: 'profilehub_not_linked' }, { status: 409 })
    if (error instanceof UserSuspendedError) return NextResponse.json({ error: `${error.message}兑换码没有被使用。`, code: error.code }, { status: 403 })
    if (error instanceof ProjectDisabledError) return NextResponse.json({ error: '对应项目暂停服务，暂时不能兑换。兑换码没有被使用，请稍后再试。', code: 'project_disabled' }, { status: 409 })
    throw error
  }
  if (result.status === 200) await attempt.release()
  const projectEventId = 'projectEventId' in result ? result.projectEventId : null
  // Runs after the response: the buyer does not wait for the project's server. The scheduler retries failures.
  if (projectEventId) after(() => dispatchProjectEvents({ ids: [projectEventId] }).catch((error) => console.error('[project-events] dispatch failed', error instanceof Error ? error.message : error)))
  if (result.outboxEventId) {
    await dispatchPendingCommerceEvents({ ids: [result.outboxEventId], limit: 1 }).catch((error) => {
      console.error(JSON.stringify({ event: 'subscription.outbox.dispatch_failed', error: error instanceof Error ? error.message : String(error) }))
    })
  }
  return NextResponse.json(result.body, { status: result.status })
}
