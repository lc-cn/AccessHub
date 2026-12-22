export type PlanAction = 'included' | 'current' | 'downgrade' | 'upgrade'

export function planAction(plan: { id: string; rank: number; isDefault: boolean }, current: { planId: string; rank: number } | null | undefined): PlanAction {
  if (plan.isDefault) return 'included'
  if (plan.id === current?.planId) return 'current'
  return plan.rank < (current?.rank ?? 0) ? 'downgrade' : 'upgrade'
}

/** Plan names are unique only within a scope, so a project's plan is shown with the project. */
export function planLabel(name: string, projectName: string | null | undefined) {
  return projectName ? `${name}（${projectName}）` : name
}

/** Rows that refer to a plan by id, with the plan's project added to the name. */
export function labelPlanNames<T extends { planId: string | null; planName: string | null }>(rows: T[], plans: { id: string; projectName: string | null }[]): T[] {
  return rows.map((row) => row.planName ? { ...row, planName: planLabel(row.planName, plans.find((plan) => plan.id === row.planId)?.projectName) } : row)
}

/** Plans grouped by scope in the order they come, the shared plans first. */
export function groupPlansByScope<T extends { projectId: string | null; projectName: string | null }>(plans: T[]) {
  const scopes = [...new Set(plans.map((plan) => plan.projectId))].sort((a, b) => Number(a !== null) - Number(b !== null))
  return scopes.map((projectId) => {
    const members = plans.filter((plan) => plan.projectId === projectId)
    return { projectId, projectName: members[0].projectName, plans: members }
  })
}
