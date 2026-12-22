import { and, desc, eq, gt, inArray, isNull, lte, or, sql, type ExtractTablesWithRelations } from 'drizzle-orm'
import type { NodePgDatabase, NodePgTransaction } from 'drizzle-orm/node-postgres'
import * as schema from './db/schema.ts'
import { planBonuses, planEntitlements, subscriptionPlans } from './db/schema.ts'
import { boostLimit, orderPlanCandidates, type PlanPolicy } from './plan-scopes.ts'

export type PlanDatabase = NodePgDatabase<typeof schema> | NodePgTransaction<typeof schema, ExtractTablesWithRelations<typeof schema>>

export function activeEntitlementOf(userId: string, now: Date) {
  return and(eq(planEntitlements.userId, userId), lte(planEntitlements.startsAt, now), or(isNull(planEntitlements.expiresAt), gt(planEntitlements.expiresAt, now)))
}

const planColumns = {
  planId: subscriptionPlans.id, planName: subscriptionPlans.name, rank: subscriptionPlans.rank, projectId: subscriptionPlans.projectId,
  rateLimit: subscriptionPlans.rateLimit, dailyLimit: subscriptionPlans.dailyLimit,
  weeklyLimit: subscriptionPlans.weeklyLimit, monthlyLimit: subscriptionPlans.monthlyLimit,
}

/** The highest bonus per held plan; rules never add up, and lapse with either plan. */
async function readBonuses(database: PlanDatabase, heldPlanIds: string[]) {
  if (heldPlanIds.length < 2) return new Map<string, number>()
  const rows = await database.select({ planId: planBonuses.planId, percent: sql<number>`max(${planBonuses.percent})`.mapWith(Number) }).from(planBonuses)
    .where(and(inArray(planBonuses.planId, heldPlanIds), inArray(planBonuses.withPlanId, heldPlanIds))).groupBy(planBonuses.planId)
  return new Map(rows.map((row) => [row.planId, row.percent]))
}

/** Every plan the user currently holds, once per plan, with any bonus applied to its limits. */
export async function readHeldPlans(database: PlanDatabase, userId: string, now = new Date()): Promise<PlanPolicy[]> {
  const rows = await database.select({ ...planColumns, expiresAt: planEntitlements.expiresAt }).from(planEntitlements)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, planEntitlements.planId))
    .where(activeEntitlementOf(userId, now))
    .orderBy(desc(subscriptionPlans.rank), sql`${planEntitlements.expiresAt} desc nulls first`)
  const held = [...new Map(rows.toReversed().map((row) => [row.planId, row])).values()].toReversed()
  const bonuses = await readBonuses(database, held.map((plan) => plan.planId))
  return held.map((plan) => {
    const bonusPercent = bonuses.get(plan.planId) ?? 0
    return { ...plan, isDefault: false, bonusPercent, dailyLimit: boostLimit(plan.dailyLimit, bonusPercent), weeklyLimit: boostLimit(plan.weeklyLimit, bonusPercent), monthlyLimit: boostLimit(plan.monthlyLimit, bonusPercent) }
  })
}

export async function readDefaultPlans(database: PlanDatabase): Promise<PlanPolicy[]> {
  const rows = await database.select(planColumns).from(subscriptionPlans).where(eq(subscriptionPlans.isDefault, true))
  return rows.map((plan) => ({ ...plan, isDefault: true, bonusPercent: 0, expiresAt: null }))
}

/** The plans that pay for a call to a service of this project, in the order they are used. */
export async function readPlanCandidates(database: PlanDatabase, userId: string, projectId: string | null, now = new Date()) {
  // One after the other: a transaction has a single connection.
  const held = await readHeldPlans(database, userId, now)
  const defaults = await readDefaultPlans(database)
  return orderPlanCandidates(held, defaults, projectId)
}
