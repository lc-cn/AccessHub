type SubscriptionPlan = { id: string; projectId: string | null; isDefault: boolean }
type PlanEntitlement = { userId: string; planId: string }

/** Counts users by the plan that applies to them in each scope: shared, or one project. */
export function countEffectivePlanSubscribers({ plans, totalUsers, entitlements }: { plans: SubscriptionPlan[]; totalUsers: number; entitlements: PlanEntitlement[] }) {
  const counts = new Map(plans.map((plan) => [plan.id, 0]))
  const scopeOf = new Map(plans.map((plan) => [plan.id, plan.projectId]))
  const assignedUsers = new Map<string | null, Set<string>>()

  for (const entitlement of entitlements) {
    const scope = scopeOf.get(entitlement.planId)
    if (scope === undefined) continue
    const assigned = assignedUsers.get(scope) ?? new Set()
    if (assigned.has(entitlement.userId)) continue
    assignedUsers.set(scope, assigned.add(entitlement.userId))
    counts.set(entitlement.planId, (counts.get(entitlement.planId) ?? 0) + 1)
  }

  for (const plan of plans.filter((item) => item.isDefault)) {
    counts.set(plan.id, (counts.get(plan.id) ?? 0) + Math.max(0, totalUsers - (assignedUsers.get(plan.projectId)?.size ?? 0)))
  }
  return counts
}
