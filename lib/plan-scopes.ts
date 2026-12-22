import { isUnlimited } from './entitlements.ts'

export type PlanPolicy = {
  planId: string
  planName: string
  rank: number
  /** The project the plan is limited to, or null when all projects share it. */
  projectId: string | null
  isDefault: boolean
  rateLimit: number
  dailyLimit: number
  weeklyLimit: number
  monthlyLimit: number
  bonusPercent: number
  expiresAt: Date | null
}

/** A shared plan works everywhere; a project plan only for that project. */
export function planCovers(planProjectId: string | null, projectId: string | null) {
  return planProjectId === null || planProjectId === projectId
}

export function boostLimit(limit: number, percent: number) {
  return isUnlimited(limit) ? limit : Math.floor(limit * (100 + percent) / 100)
}

/**
 * Held plans come before defaults, and within each group the project's own plan
 * before the shared one. Only the highest tier counts in each scope.
 */
export function orderPlanCandidates(held: PlanPolicy[], defaults: PlanPolicy[], projectId: string | null) {
  const scopes = projectId === null ? [null] : [projectId, null]
  const highest = (plans: PlanPolicy[], scope: string | null) => plans.filter((plan) => plan.projectId === scope).sort((a, b) => b.rank - a.rank)[0]
  const isDefault = new Set(defaults.map((plan) => plan.planId))
  const paid = scopes.map((scope) => highest(held, scope)).filter((plan) => plan && !isDefault.has(plan.planId))
  return [...paid, ...scopes.map((scope) => highest(defaults, scope)).filter(Boolean)]
}
