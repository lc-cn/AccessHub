import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm'
import { openServiceAuth } from '@/lib/api-services'
import { retryDelayMs } from '@/lib/commerce-events'
import { db } from '@/lib/db'
import { account, activityLogs, orders, paymentProviders, projectEvents, projects, skus } from '@/lib/db/schema'
import { getProfileHubIssuer, PROFILEHUB_PROVIDER_ID } from '@/lib/profilehub-oauth'
import { readSigningSecrets } from '@/lib/projects'
import { normalizeAmount, presentProjectEvent, signProjectEvent, type ProjectEventType, type PurchaseEventData } from '@/lib/project-event-format'

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0]

const DELIVERY_TIMEOUT_MS = 10_000
/** What a receiver answers to a signature it cannot verify. */
const SIGNATURE_REJECTED = new Set([401, 403])
const CLAIM_LEASE_MS = 5 * 60_000
export const MAX_DELIVERY_ATTEMPTS = 12

export class ProjectEventError extends Error {}
export class ProjectDisabledError extends ProjectEventError {}

/** A project recognises its users by ProfileHub identity, so a buyer without one cannot be served. */
export async function findProjectBuyer(tx: Transaction, userId: string) {
  const issuer = getProfileHubIssuer()
  if (!issuer) return null
  const [identity] = await tx.select({ subject: account.accountId }).from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, PROFILEHUB_PROVIDER_ID))).limit(1)
  return identity ? { issuer, subject: identity.subject } : null
}

/**
 * Appends to the project's event log. Taking the number by updating the project
 * row locks it until commit, so numbers become visible in order: a reader that
 * has seen number N will never find a smaller one appearing later.
 */
async function appendEvent(tx: Transaction, input: { projectId: string; type: ProjectEventType; grantId: string; data: PurchaseEventData }) {
  const [project] = await tx.update(projects).set({ lastEventSequence: sql`${projects.lastEventSequence} + 1` })
    .where(eq(projects.id, input.projectId)).returning({ sequence: projects.lastEventSequence, code: projects.code, name: projects.name, siteUrl: projects.siteUrl, webhookUrl: projects.webhookUrl, enabled: projects.enabled })
  if (!project) throw new ProjectEventError('项目不存在')
  // A disabled project cannot be told about the purchase, so nobody would provide it.
  if (!project.enabled && input.type === 'purchase.completed') throw new ProjectDisabledError('项目已停用')
  const [event] = await tx.insert(projectEvents).values({
    id: randomUUID(), projectId: input.projectId, sequence: project.sequence, type: input.type, grantId: input.grantId, data: input.data,
    deliveryStatus: project.webhookUrl ? 'pending' : 'pull_only', createdAt: new Date(),
  }).returning({ id: projectEvents.id })
  return { id: event.id, projectCode: project.code, projectName: project.name, siteUrl: project.siteUrl }
}

/** `projectId` and `product` come from the redeem code, not from the SKU, which may have changed since the sale. */
export async function recordPurchaseCompleted(tx: Transaction, input: { grantId: string; skuId: string; projectId: string; product: string; orderId: string | null; months: number; buyer: PurchaseEventData['buyer'] }) {
  const [sku] = await tx.select({ code: skus.code }).from(skus).where(eq(skus.id, input.skuId)).limit(1)
  if (!sku) throw new ProjectEventError('SKU 不存在')
  const [order] = input.orderId
    ? await tx.select({ externalOrderId: orders.externalOrderId, provider: paymentProviders.code, amount: orders.amount, currency: orders.currency })
      .from(orders).leftJoin(paymentProviders, eq(paymentProviders.id, orders.providerId)).where(eq(orders.id, input.orderId)).limit(1)
    : []
  const amount = normalizeAmount(order?.amount)
  const event = await appendEvent(tx, {
    projectId: input.projectId, type: 'purchase.completed', grantId: input.grantId,
    data: {
      grantId: input.grantId, orderId: input.orderId, externalOrderId: order?.externalOrderId ?? null, provider: order?.provider ?? null,
      product: input.product, skuCode: sku.code, months: input.months, amount, currency: amount === null ? null : order?.currency ?? null, buyer: input.buyer,
    },
  })
  return event
}

/** Tells the project to withdraw one grant, for example after a refund handled outside AccessHub. */
export async function revokePurchase(input: { projectId: string; eventId: string; actorId: string }) {
  return db.transaction(async (tx) => {
    const [completed] = await tx.select().from(projectEvents).where(and(
      eq(projectEvents.id, input.eventId), eq(projectEvents.projectId, input.projectId), eq(projectEvents.type, 'purchase.completed'),
    )).limit(1)
    if (!completed) throw new ProjectEventError('购买事件不存在')
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`project_grant:${completed.grantId}`}))`)
    const [existing] = await tx.select({ id: projectEvents.id }).from(projectEvents).where(and(
      eq(projectEvents.projectId, input.projectId), eq(projectEvents.grantId, completed.grantId), eq(projectEvents.type, 'purchase.revoked'),
    )).limit(1)
    if (existing) throw new ProjectEventError('这份权益已经撤销')
    const event = await appendEvent(tx, { projectId: input.projectId, type: 'purchase.revoked', grantId: completed.grantId, data: completed.data as PurchaseEventData })
    await tx.insert(activityLogs).values({ id: randomUUID(), actorId: input.actorId, action: 'project_purchase.revoked', resourceType: 'project', resourceId: input.projectId, detail: `grant:${completed.grantId}` })
    return event
  })
}

export async function retryProjectEvent(input: { projectId: string; eventId: string }) {
  const [event] = await db.update(projectEvents).set({ deliveryStatus: 'pending', deliveryAttempts: 0, nextAttemptAt: null, claimedAt: null, lastError: null })
    .where(and(eq(projectEvents.id, input.eventId), eq(projectEvents.projectId, input.projectId), inArray(projectEvents.deliveryStatus, ['pending', 'failed', 'delivered', 'pull_only']))).returning({ id: projectEvents.id })
  if (!event) throw new ProjectEventError('事件不存在或正在投递')
  return event
}

/** Pushes due events. Delivery is at-least-once; receivers deduplicate by event id. */
export async function dispatchProjectEvents(options: { ids?: string[]; limit?: number } = {}, send: typeof fetch = fetch) {
  const now = new Date()
  const stale = new Date(now.getTime() - CLAIM_LEASE_MS)
  const due = or(
    and(eq(projectEvents.deliveryStatus, 'pending'), or(isNull(projectEvents.nextAttemptAt), lte(projectEvents.nextAttemptAt, now))),
    and(eq(projectEvents.deliveryStatus, 'delivering'), lt(projectEvents.claimedAt, stale)),
  )
  const candidates = await db.select({ id: projectEvents.id }).from(projectEvents).innerJoin(projects, eq(projects.id, projectEvents.projectId))
    .where(and(due, eq(projects.enabled, true), options.ids?.length ? inArray(projectEvents.id, options.ids) : undefined))
    .orderBy(asc(projectEvents.createdAt)).limit(Math.min(Math.max(options.limit ?? 50, 1), 100))

  const result = { delivered: 0, failed: 0 }
  // A few at a time: one slow receiver must not hold back every other project.
  const queue = candidates.map((candidate) => candidate.id)
  await Promise.all(Array.from({ length: Math.min(5, queue.length) }, async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      const claimedAt = new Date()
      const [event] = await db.update(projectEvents).set({ deliveryStatus: 'delivering', claimedAt, deliveryAttempts: sql`${projectEvents.deliveryAttempts} + 1` })
        .where(and(eq(projectEvents.id, id), due)).returning()
      if (!event) continue
      const error = await deliver(event, send)
      const attemptsLeft = event.deliveryAttempts < MAX_DELIVERY_ATTEMPTS
      await db.update(projectEvents).set(error === null
        ? { deliveryStatus: 'delivered', deliveredAt: new Date(), nextAttemptAt: null, lastError: null }
        : { deliveryStatus: attemptsLeft ? 'pending' : 'failed', nextAttemptAt: attemptsLeft ? new Date(Date.now() + retryDelayMs(event.deliveryAttempts, { baseDelayMs: 60_000, maxDelayMs: 12 * 3_600_000 })) : null, lastError: error.slice(0, 500) })
        .where(and(eq(projectEvents.id, id), eq(projectEvents.claimedAt, claimedAt)))
      result[error === null ? 'delivered' : 'failed'] += 1
    }
  }))
  return result
}

async function deliver(event: typeof projectEvents.$inferSelect, send: typeof fetch): Promise<string | null> {
  try {
    const [[project], secrets] = await Promise.all([
      db.select({ code: projects.code, webhookUrl: projects.webhookUrl }).from(projects).where(eq(projects.id, event.projectId)).limit(1),
      readSigningSecrets(event.projectId),
    ])
    if (!project?.webhookUrl || !secrets.length) return '项目尚未配置通知地址或凭据'
    const body = JSON.stringify(presentProjectEvent(event, project.code))
    let status = 0
    // Replaced secrets remain only while the project may not have switched yet.
    for (const secret of secrets) {
      const timestamp = Math.floor(Date.now() / 1000)
      const response = await send(project.webhookUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-accesshub-event-id': event.id,
          'x-accesshub-timestamp': String(timestamp),
          'x-accesshub-signature': signProjectEvent(openServiceAuth(secret).token!, event.id, timestamp, body),
        },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      })
      await response.body?.cancel().catch(() => {})
      if (response.ok) return null
      status = response.status
      if (!SIGNATURE_REJECTED.has(status)) break
    }
    return `项目返回 HTTP ${status}`
  } catch (error) {
    if (!(error instanceof Error)) return '投递失败'
    // `fetch` hides the reason, such as a DNS or TLS failure, behind "fetch failed".
    const cause = error.cause as { code?: unknown; message?: unknown } | undefined
    const reason = cause?.code ?? cause?.message
    return reason ? `${error.message}（${String(reason)}）` : error.message
  }
}

export async function readProjectEvents(projectId: string, after: number, limit: number) {
  const rows = await db.select().from(projectEvents).where(and(eq(projectEvents.projectId, projectId), gt(projectEvents.sequence, after)))
    .orderBy(asc(projectEvents.sequence)).limit(limit + 1)
  const page = rows.slice(0, limit)
  return { rows: page, nextCursor: page.at(-1)?.sequence ?? after, hasMore: rows.length > limit }
}

export function listRecentProjectEvents(projectId: string) {
  return db.select().from(projectEvents).where(eq(projectEvents.projectId, projectId)).orderBy(desc(projectEvents.sequence)).limit(100)
}
