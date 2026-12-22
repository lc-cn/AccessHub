import { and, asc, desc, eq, getTableColumns, or, sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { shownRole } from '@/lib/admin-role'
import type { db } from '@/lib/db'
import { activityLogs, orders, payments, projects, providerEvents, redeemCodes, skus, subscriptionPlans, subscriptions, user } from '@/lib/db/schema'

type Database = Pick<typeof db, 'select'>
export type AdminListQuery = { q: string; status: string; plan: string; sku: string; sort: string; page: number }
/** `counts` covers the search but not the chosen status, so every filter can show how much it holds. */
export type AdminListPage<T> = { items: T[]; total: number; page: number; pageSize: number; counts: Record<string, number> }

export const adminListPageSize = 20
const maxPage = 10_000

export function parseAdminListQuery(params: URLSearchParams): AdminListQuery {
  const page = Number(params.get('page'))
  const text = (name: string) => (params.get(name) ?? '').trim().slice(0, 200)
  return {
    q: text('q'),
    status: text('status'),
    plan: text('plan'),
    sku: text('sku'),
    sort: text('sort'),
    page: Number.isSafeInteger(page) && page >= 1 && page <= maxPage ? page : 1,
  }
}

/** Matches the text anywhere, taking `%`, `_` and `\` literally. */
function contains(q: string, ...values: Array<SQL | AnyPgColumn>) {
  if (!q) return undefined
  const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`
  return or(...values.map((value) => sql`${value} ilike ${pattern}`))
}

/** The chosen order, or the first of `columns` descending. The id breaks ties, so that pages never overlap. */
function orderBy(sort: string, columns: Record<string, AnyPgColumn>, id: AnyPgColumn) {
  const chosen = columns[sort.replace(/^-/, '')]
  if (!chosen || !Object.hasOwn(columns, sort.replace(/^-/, ''))) return [desc(Object.values(columns)[0]), asc(id)]
  return [sort.startsWith('-') ? sql`${chosen} desc nulls last` : sql`${chosen} asc nulls last`, asc(id)]
}

const orderEventStatus = sql<string | null>`(select e."status" from ${providerEvents} e where e."providerId" = ${orders.providerId} and e."externalEventId" = ${orders.externalOrderId} order by e."createdAt" desc limit 1)`
const orderHasCodes = sql`exists (select 1 from ${redeemCodes} c where c."orderId" = ${orders.id})`

/** Where an order stands, from the payment event to the message that carries its codes. */
export const orderLifecycle = sql<OrderLifecycle>`case
  when ${orders.deliveryStatus} = 'unknown' then 'unknown'
  when ${orders.deliveryStatus} = 'failed' or ${orderEventStatus} = 'failed' then 'failed'
  when ${orders.deliveryStatus} = 'not_requested' or ${orderEventStatus} = 'ignored' then case when ${orderHasCodes} then 'complete' else 'unavailable' end
  when ${orders.deliveryStatus} = 'sent' then 'complete'
  when ${orders.deliveryStatus} in ('sending', 'pending') or ${orderHasCodes} or ${orderEventStatus} in ('received', 'queued', 'processing', 'workflow_started') then 'processing'
  else 'waiting' end`
export type OrderLifecycle = 'complete' | 'processing' | 'failed' | 'unknown' | 'waiting' | 'unavailable'

const codeState = sql<string>`case when ${redeemCodes.redeemedAt} is not null then 'redeemed' when ${redeemCodes.expiresAt} < now() then 'expired' else 'available' end`

/** Counts per status, plus the requested page of rows in that status. */
async function readPage<T>(query: AdminListQuery, readCounts: () => PromiseLike<Array<{ status: string | null; count: number }>>, readRows: (limit: number, offset: number) => PromiseLike<T[]>, statuses: Record<string, string[]> = {}): Promise<AdminListPage<T>> {
  const [rows, items] = await Promise.all([readCounts(), readRows(adminListPageSize, (query.page - 1) * adminListPageSize)])
  const counts: Record<string, number> = { all: 0 }
  for (const row of rows) { counts[row.status ?? ''] = row.count; counts.all += row.count }
  for (const [name, members] of Object.entries(statuses)) counts[name] = members.reduce((sum, member) => sum + (counts[member] ?? 0), 0)
  return { items, total: !query.status ? counts.all : Object.hasOwn(counts, query.status) ? counts[query.status] : 0, page: query.page, pageSize: adminListPageSize, counts }
}

const count = sql<number>`count(*)::int`.mapWith(Number)
const byStatus = (column: SQL | AnyPgColumn, status: string, groups: Record<string, string[]> = {}) =>
  !status ? undefined : Object.hasOwn(groups, status) ? or(...groups[status].map((member) => sql`${column} = ${member}`)) : sql`${column} = ${status}`

/** A suspended user keeps the role, so the role and the suspension can both be filtered. */
const userState = () => sql<string>`${shownRole()} || case when ${user.suspendedAt} is null then '' else ':suspended' end`
const userGroups = { admin: ['admin', 'admin:suspended'], user: ['user', 'user:suspended'], suspended: ['admin:suspended', 'user:suspended'] }
const orderGroups = { attention: ['failed', 'unknown'] }

const readers = {
  users: (db: Database, query: AdminListQuery) => {
    const matches = contains(query.q, user.name, user.email, user.id)
    return readPage(query,
      () => {
        const states = db.select({ status: userState().as('status') }).from(user).where(matches).as('states')
        return db.select({ status: states.status, count }).from(states).groupBy(states.status)
      },
      (limit, offset) => db.select({ id: user.id, name: user.name, email: user.email, image: user.image, role: shownRole(), suspendedAt: user.suspendedAt, createdAt: user.createdAt }).from(user)
        .where(and(matches, byStatus(userState(), query.status, userGroups))).orderBy(...orderBy(query.sort, { createdAt: user.createdAt, name: user.name }, user.id)).limit(limit).offset(offset),
      userGroups)
  },
  subscriptions: (db: Database, query: AdminListQuery) => {
    const matches = and(
      contains(query.q, subscriptions.id, user.name, user.email, subscriptionPlans.name, skus.code),
      query.plan ? eq(subscriptions.planId, query.plan) : undefined)
    return readPage(query,
      () => db.select({ status: subscriptions.status, count }).from(subscriptions).innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId)).leftJoin(skus, eq(skus.id, subscriptions.skuId)).leftJoin(user, eq(user.id, subscriptions.userId)).where(matches).groupBy(subscriptions.status),
      (limit, offset) => db.select({ ...getTableColumns(subscriptions), userName: user.name, userEmail: user.email, planName: subscriptionPlans.name, projectName: projects.name, skuCode: skus.code }).from(subscriptions)
        .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId)).leftJoin(projects, eq(projects.id, subscriptionPlans.projectId)).leftJoin(skus, eq(skus.id, subscriptions.skuId)).leftJoin(user, eq(user.id, subscriptions.userId))
        .where(and(matches, byStatus(subscriptions.status, query.status))).orderBy(...orderBy(query.sort, { updatedAt: subscriptions.updatedAt, currentPeriodEnd: subscriptions.currentPeriodEnd }, subscriptions.id)).limit(limit).offset(offset))
  },
  orders: (db: Database, query: AdminListQuery) => {
    const matches = contains(query.q, orders.id, orders.userId, orders.externalOrderId, orders.externalOfferTitle, orders.externalOfferId, skus.code, skus.name,
      sql`(select string_agg(c."code", ' ') from ${redeemCodes} c where c."orderId" = ${orders.id})`)
    return readPage(query,
      () => {
        const states = db.select({ status: sql<string>`${orderLifecycle}`.as('status') }).from(orders).leftJoin(skus, eq(skus.id, orders.skuId)).where(matches).as('states')
        return db.select({ status: states.status, count }).from(states).groupBy(states.status)
      },
      (limit, offset) => db.select({
        id: orders.id, providerId: orders.providerId, externalOrderId: orders.externalOrderId, externalOfferTitle: orders.externalOfferTitle,
        skuCode: skus.code, skuName: skus.name, amount: orders.amount, currency: orders.currency, createdAt: orders.createdAt, lifecycle: orderLifecycle,
        error: sql<string | null>`coalesce((select e."error" from ${providerEvents} e where e."providerId" = ${orders.providerId} and e."externalEventId" = ${orders.externalOrderId} order by e."createdAt" desc limit 1), ${orders.deliveryLastError})`,
        codeCount: sql<number>`(select count(*)::int from ${redeemCodes} c where c."orderId" = ${orders.id})`.mapWith(Number),
        redeemedCount: sql<number>`(select count(*)::int from ${redeemCodes} c where c."orderId" = ${orders.id} and c."redeemedAt" is not null)`.mapWith(Number),
      }).from(orders).leftJoin(skus, eq(skus.id, orders.skuId))
        .where(and(matches, byStatus(orderLifecycle, query.status, orderGroups))).orderBy(...orderBy(query.sort, { createdAt: orders.createdAt }, orders.id)).limit(limit).offset(offset),
      orderGroups)
  },
  'redeem-codes': (db: Database, query: AdminListQuery) => {
    const matches = and(
      contains(query.q, redeemCodes.code, subscriptionPlans.name, skus.code, skus.name, user.name, user.email),
      query.sku ? eq(redeemCodes.skuId, query.sku) : undefined)
    return readPage(query,
      () => {
        const states = db.select({ status: sql<string>`${codeState}`.as('status') }).from(redeemCodes).leftJoin(subscriptionPlans, eq(subscriptionPlans.id, redeemCodes.planId)).leftJoin(skus, eq(skus.id, redeemCodes.skuId)).leftJoin(user, eq(user.id, redeemCodes.redeemedBy)).where(matches).as('states')
        return db.select({ status: states.status, count }).from(states).groupBy(states.status)
      },
      (limit, offset) => db.select({
        id: redeemCodes.id, code: redeemCodes.code, kind: redeemCodes.kind, planId: redeemCodes.planId, planName: subscriptionPlans.name, projectName: projects.name, credits: redeemCodes.credits,
        externalProduct: redeemCodes.externalProduct, durationValue: redeemCodes.durationValue, durationUnit: redeemCodes.durationUnit, skuId: redeemCodes.skuId, skuCode: skus.code, orderId: redeemCodes.orderId,
        expiresAt: redeemCodes.expiresAt, redeemedAt: redeemCodes.redeemedAt, redeemedBy: redeemCodes.redeemedBy, redeemedByName: user.name, createdAt: redeemCodes.createdAt, state: codeState,
      }).from(redeemCodes).leftJoin(subscriptionPlans, eq(subscriptionPlans.id, redeemCodes.planId)).leftJoin(projects, sql`${projects.id} = coalesce(${redeemCodes.projectId}, ${subscriptionPlans.projectId})`).leftJoin(skus, eq(skus.id, redeemCodes.skuId)).leftJoin(user, eq(user.id, redeemCodes.redeemedBy))
        .where(and(matches, byStatus(codeState, query.status))).orderBy(...orderBy(query.sort, { createdAt: redeemCodes.createdAt, redeemedAt: redeemCodes.redeemedAt }, redeemCodes.id)).limit(limit).offset(offset))
  },
  payments: (db: Database, query: AdminListQuery) => {
    const matches = contains(query.q, payments.id, payments.externalPaymentId, payments.orderId, orders.externalOrderId, orders.externalOfferTitle)
    return readPage(query,
      () => db.select({ status: payments.status, count }).from(payments).leftJoin(orders, eq(orders.id, payments.orderId)).where(matches).groupBy(payments.status),
      (limit, offset) => db.select({ id: payments.id, orderId: payments.orderId, orderTitle: orders.externalOfferTitle, externalOrderId: orders.externalOrderId, providerId: payments.providerId, externalPaymentId: payments.externalPaymentId, status: payments.status, amount: payments.amount, currency: payments.currency, paidAt: payments.paidAt, createdAt: payments.createdAt }).from(payments).leftJoin(orders, eq(orders.id, payments.orderId))
        .where(and(matches, byStatus(payments.status, query.status))).orderBy(...orderBy(query.sort, { createdAt: payments.createdAt }, payments.id)).limit(limit).offset(offset))
  },
  'afdian-events': (db: Database, query: AdminListQuery) => {
    const matches = and(eq(providerEvents.providerId, 'psp-afdian'), contains(query.q, providerEvents.externalEventId, providerEvents.type, providerEvents.error))
    return readPage(query,
      () => db.select({ status: providerEvents.status, count }).from(providerEvents).where(matches).groupBy(providerEvents.status),
      (limit, offset) => db.select({ id: providerEvents.id, providerId: providerEvents.providerId, externalEventId: providerEvents.externalEventId, type: providerEvents.type, status: providerEvents.status, error: providerEvents.error, attemptCount: providerEvents.attemptCount, processedAt: providerEvents.processedAt, createdAt: providerEvents.createdAt, orderId: orders.id }).from(providerEvents)
        .leftJoin(orders, and(eq(orders.providerId, providerEvents.providerId), eq(orders.externalOrderId, providerEvents.externalEventId)))
        .where(and(matches, byStatus(providerEvents.status, query.status))).orderBy(...orderBy(query.sort, { createdAt: providerEvents.createdAt }, providerEvents.id)).limit(limit).offset(offset))
  },
  logs: (db: Database, query: AdminListQuery) => {
    const matches = contains(query.q, activityLogs.action, activityLogs.resourceId, activityLogs.detail, user.name, user.email)
    return readPage(query,
      () => db.select({ status: activityLogs.resourceType, count }).from(activityLogs).leftJoin(user, eq(user.id, activityLogs.actorId)).where(matches).groupBy(activityLogs.resourceType),
      (limit, offset) => db.select({ ...getTableColumns(activityLogs), actorName: user.name }).from(activityLogs).leftJoin(user, eq(user.id, activityLogs.actorId))
        .where(and(matches, byStatus(activityLogs.resourceType, query.status))).orderBy(...orderBy(query.sort, { createdAt: activityLogs.createdAt }, activityLogs.id)).limit(limit).offset(offset))
  },
}

export type AdminListResource = keyof typeof readers
export type AdminListItem<R extends AdminListResource> = Awaited<ReturnType<(typeof readers)[R]>>['items'][number]

export const isAdminListResource = (resource: string): resource is AdminListResource => Object.hasOwn(readers, resource)
export const readAdminList = <R extends AdminListResource>(db: Database, resource: R, query: AdminListQuery) => readers[resource](db, query) as Promise<AdminListPage<AdminListItem<R>>>

/** One order with everything its page shows. Unlike a list, it finds an order of any age. */
export async function readAdminOrder(db: Database, id: string) {
  const [order] = await db.select({ ...getTableColumns(orders), skuCode: skus.code, skuName: skus.name, lifecycle: orderLifecycle }).from(orders).leftJoin(skus, eq(skus.id, orders.skuId)).where(eq(orders.id, id)).limit(1)
  if (!order) return null
  const [codes, orderPayments, [providerEvent]] = await Promise.all([
    db.select({ id: redeemCodes.id, code: redeemCodes.code, kind: redeemCodes.kind, planId: redeemCodes.planId, planName: subscriptionPlans.name, projectName: projects.name, credits: redeemCodes.credits, durationValue: redeemCodes.durationValue, durationUnit: redeemCodes.durationUnit, redeemedAt: redeemCodes.redeemedAt, redeemedBy: redeemCodes.redeemedBy, redeemedByName: user.name, createdAt: redeemCodes.createdAt }).from(redeemCodes)
      .leftJoin(subscriptionPlans, eq(subscriptionPlans.id, redeemCodes.planId)).leftJoin(projects, sql`${projects.id} = coalesce(${redeemCodes.projectId}, ${subscriptionPlans.projectId})`).leftJoin(user, eq(user.id, redeemCodes.redeemedBy))
      .where(eq(redeemCodes.orderId, id)).orderBy(asc(redeemCodes.createdAt), asc(redeemCodes.id)),
    db.select({ id: payments.id, externalPaymentId: payments.externalPaymentId, status: payments.status, amount: payments.amount, currency: payments.currency, paidAt: payments.paidAt, createdAt: payments.createdAt }).from(payments).where(eq(payments.orderId, id)).orderBy(desc(payments.createdAt)),
    order.providerId && order.externalOrderId
      ? db.select({ id: providerEvents.id, providerId: providerEvents.providerId, externalEventId: providerEvents.externalEventId, type: providerEvents.type, status: providerEvents.status, error: providerEvents.error, attemptCount: providerEvents.attemptCount, queuedAt: providerEvents.queuedAt, processingStartedAt: providerEvents.processingStartedAt, nextAttemptAt: providerEvents.nextAttemptAt, workflowInstanceId: providerEvents.workflowInstanceId, processedAt: providerEvents.processedAt, createdAt: providerEvents.createdAt, updatedAt: providerEvents.updatedAt }).from(providerEvents)
        .where(and(eq(providerEvents.providerId, order.providerId), eq(providerEvents.externalEventId, order.externalOrderId))).orderBy(desc(providerEvents.createdAt)).limit(1)
      : Promise.resolve([]),
  ])
  return { ...order, codes, payments: orderPayments, providerEvent: providerEvent ?? null }
}
