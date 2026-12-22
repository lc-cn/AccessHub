import { randomUUID } from 'node:crypto'
import { and, desc, eq, gt, gte, isNull, or, sql } from 'drizzle-orm'
import { withRequestDatabase } from '@/lib/db'
import { apiUsage, creditGrants, creditTransactions } from '@/lib/db/schema'
import { runAllowanceOperation } from '@/lib/gateway-allowance-execution'
import { readPlanCandidates, type PlanDatabase } from '@/lib/plan-policies'
import { retryAfterSeconds, usagePeriodKeys } from '@/lib/usage-periods'
import { selectAllowance, type UsageSnapshot } from '@/lib/usage-allowance'

export type AllowanceCharge =
  | { kind: 'plan'; planId: string; usageDate: string; units: number }
  | { kind: 'credits'; grants: Array<{ id: string; units: number }>; referenceId?: string }

export type AllowanceReservation = {
  ok: true
  plan: string
  allowancePlan: string | null
  allowanceSource: 'current_plan' | 'default_fallback' | 'default_plan' | 'credits' | 'free'
  creditUsed: boolean
  creditsRemaining: number
  usage: UsageSnapshot | null
  units: number
  /** What was deducted, so an unsuccessful call can be refunded exactly. Absent for free calls and dry runs. */
  charge?: AllowanceCharge
} | {
  ok: false
  status: 403 | 429
  body: Record<string, unknown>
}

export function reserveApiUsage(userId: string, units = 1, referenceId?: string, options: { commit?: boolean; projectId?: string | null } = {}): Promise<AllowanceReservation> {
  if (!Number.isSafeInteger(units) || units < 0) throw new RangeError('Usage units must be a non-negative integer')
  if (units === 0) {
    return Promise.resolve({
      ok: true,
      plan: 'free',
      allowancePlan: null,
      allowanceSource: 'free',
      creditUsed: false,
      creditsRemaining: 0,
      usage: null,
      units,
    })
  }
  const commit = options.commit !== false
  const projectId = options.projectId ?? null
  return withRequestDatabase((database) => runAllowanceOperation({
    commit,
    read: () => evaluateApiUsage(database, userId, projectId, units, referenceId, false),
    transaction: () => database.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`)
      return evaluateApiUsage(tx, userId, projectId, units, referenceId, true)
    }),
  }))
}

/**
 * Returns the quota or Credits taken by a reservation whose upstream call did
 * not succeed. The per-minute count stays: it limits attempts, not successes,
 * so a failing upstream cannot be called without bound.
 */
export function refundApiUsage(userId: string, charge: AllowanceCharge) {
  return withRequestDatabase((database) => database.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`)
    if (charge.kind === 'plan') {
      await tx.update(apiUsage).set({ requestCount: sql`greatest(${apiUsage.requestCount} - ${charge.units}, 0)` })
        .where(and(eq(apiUsage.userId, userId), eq(apiUsage.planId, charge.planId), eq(apiUsage.usageDate, charge.usageDate)))
      return
    }
    for (const grant of charge.grants) {
      const [restored] = await tx.update(creditGrants).set({ remainingCredits: sql`${creditGrants.remainingCredits} + ${grant.units}` })
        .where(and(eq(creditGrants.id, grant.id), eq(creditGrants.userId, userId))).returning({ balance: creditGrants.remainingCredits })
      if (restored) await tx.insert(creditTransactions).values({ id: randomUUID(), userId, creditGrantId: grant.id, delta: grant.units, balanceAfter: restored.balance, reason: 'api_usage_refund', referenceId: charge.referenceId })
    }
  }))
}

async function evaluateApiUsage(tx: PlanDatabase, userId: string, projectId: string | null, units: number, referenceId: string | undefined, commit: boolean): Promise<AllowanceReservation> {
  const now = new Date()
  const minuteStart = new Date(now.getTime() - 60_000)
  const { today, weekStart, monthStart } = usagePeriodKeys(now)
  const plans = await readPlanCandidates(tx, userId, projectId, now)
  const loadUsage = async (planId: string) => {
    const [totals] = await tx.select({
      daily: sql<number>`coalesce(sum(${apiUsage.requestCount}) filter (where ${apiUsage.usageDate} = ${today}), 0)::int`.mapWith(Number),
      weekly: sql<number>`coalesce(sum(${apiUsage.requestCount}) filter (where ${apiUsage.usageDate} >= ${weekStart}), 0)::int`.mapWith(Number),
      monthly: sql<number>`coalesce(sum(${apiUsage.requestCount}) filter (where ${apiUsage.usageDate} >= ${monthStart}), 0)::int`.mapWith(Number),
    }).from(apiUsage).where(and(eq(apiUsage.userId, userId), eq(apiUsage.planId, planId), gte(apiUsage.usageDate, monthStart < weekStart ? monthStart : weekStart)))
    const [todayUsage] = await tx.select().from(apiUsage).where(and(eq(apiUsage.userId, userId), eq(apiUsage.planId, planId), eq(apiUsage.usageDate, today))).orderBy(desc(apiUsage.windowStartedAt)).limit(1)
    const usage: UsageSnapshot = { minute: todayUsage?.windowStartedAt && todayUsage.windowStartedAt > minuteStart ? todayUsage.windowCount : 0, daily: totals?.daily ?? 0, weekly: totals?.weekly ?? 0, monthly: totals?.monthly ?? 0 }
    return { usage, todayUsage }
  }

  const evaluated = []
  for (const plan of plans) {
    const source = !plan.isDefault ? 'current_plan' as const : plans[0].isDefault ? 'default_plan' as const : 'default_fallback' as const
    const snapshot = await loadUsage(plan.planId)
    evaluated.push({ plan, source, snapshot, policy: plan, usage: snapshot.usage })
  }
  const allowance = selectAllowance(evaluated, units)
  const selected = allowance.selected
  const lastWindowStartedAt = evaluated.at(-1)?.snapshot.todayUsage?.windowStartedAt
  let creditUsed = false
  let charge: AllowanceCharge | undefined

  if (!selected) {
    const grants = await tx.select({ id: creditGrants.id, remainingCredits: creditGrants.remainingCredits }).from(creditGrants)
      .where(and(eq(creditGrants.userId, userId), gt(creditGrants.remainingCredits, 0), or(isNull(creditGrants.expiresAt), gt(creditGrants.expiresAt, now))))
      .orderBy(sql`${creditGrants.expiresAt} asc nulls last`, creditGrants.createdAt)
    const available = grants.reduce((sum, grant) => sum + grant.remainingCredits, 0)
    if (available < units && !plans.length) return { ok: false, status: 403, body: { error: 'access_policy_missing' } }
    if (available < units) return { ok: false, status: 429, body: { error: 'usage_limit_exceeded', period: allowance.exceeded?.period, limit: allowance.exceeded?.limit, used: allowance.exceeded?.used, requiredUnits: units, creditsRemaining: available, retryAfterSeconds: allowance.exceeded ? retryAfterSeconds(allowance.exceeded.period, now, lastWindowStartedAt) : undefined } }
    let remaining = units
    if (commit) {
      const charged: Array<{ id: string; units: number }> = []
      for (const grant of grants) {
        if (!remaining) break
        const deduction = Math.min(remaining, grant.remainingCredits)
        const balanceAfter = grant.remainingCredits - deduction
        await tx.update(creditGrants).set({ remainingCredits: balanceAfter }).where(eq(creditGrants.id, grant.id))
        await tx.insert(creditTransactions).values({ id: randomUUID(), userId, creditGrantId: grant.id, delta: -deduction, balanceAfter, reason: 'api_usage', referenceId })
        charged.push({ id: grant.id, units: deduction })
        remaining -= deduction
      }
      charge = { kind: 'credits', grants: charged, referenceId }
    }
    creditUsed = true
  } else if (commit) {
    const { todayUsage } = selected.snapshot
    charge = { kind: 'plan', planId: selected.plan.planId, usageDate: today, units }
    if (todayUsage) {
      const inCurrentWindow = todayUsage.windowStartedAt > minuteStart
      await tx.update(apiUsage).set({ requestCount: todayUsage.requestCount + units, windowCount: inCurrentWindow ? todayUsage.windowCount + units : units, windowStartedAt: inCurrentWindow ? todayUsage.windowStartedAt : now }).where(eq(apiUsage.id, todayUsage.id))
    } else {
      await tx.insert(apiUsage).values({ id: randomUUID(), userId, planId: selected.plan.planId, usageDate: today, requestCount: units, windowCount: units, windowStartedAt: now })
    }
  }

  const [creditTotal] = await tx.select({ total: sql<number>`coalesce(sum(${creditGrants.remainingCredits}), 0)::int`.mapWith(Number) }).from(creditGrants).where(and(eq(creditGrants.userId, userId), gt(creditGrants.remainingCredits, 0), or(isNull(creditGrants.expiresAt), gt(creditGrants.expiresAt, now))))
  const chargedUnits = commit ? units : 0
  const usage = selected ? { minute: selected.snapshot.usage.minute + chargedUnits, daily: selected.snapshot.usage.daily + chargedUnits, weekly: selected.snapshot.usage.weekly + chargedUnits, monthly: selected.snapshot.usage.monthly + chargedUnits } : null
  return { ok: true, plan: plans[0]?.planName ?? 'credits', allowancePlan: selected?.plan.planName ?? null, allowanceSource: selected?.source ?? 'credits', creditUsed, creditsRemaining: creditTotal?.total ?? 0, usage, units, charge }
}
