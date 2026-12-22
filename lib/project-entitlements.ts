import { and, eq, isNotNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { account, apiServices, permissions, planPermissionGrants, subscriptionPlans, user } from '@/lib/db/schema'
import { hasPermission, resolveUserPermissions } from '@/lib/permissions'
import { readDefaultPlans, readPlanCandidates } from '@/lib/plan-policies'
import { orderPlanCandidates, type PlanPolicy } from '@/lib/plan-scopes'
import { suspensionState } from '@/lib/user-suspension'
import { getProfileHubIssuer, PROFILEHUB_PROVIDER_ID } from '@/lib/profilehub-oauth'

const limit = (value: number) => value === -1 ? null : value

function presentPlan(plan: PlanPolicy) {
  return {
    id: plan.planId,
    name: plan.planName,
    rank: plan.rank,
    scope: plan.projectId === null ? 'shared' as const : 'project' as const,
    default: plan.isDefault,
    expiresAt: plan.expiresAt?.toISOString() ?? null,
    bonusPercent: plan.bonusPercent,
    limits: { minute: limit(plan.rateLimit), day: limit(plan.dailyLimit), week: limit(plan.weeklyLimit), month: limit(plan.monthlyLimit) },
  }
}

/**
 * Codes a project may learn about: those its own services or plans use, and shared
 * ones that no other project uses. An administrator holds every permission, so
 * without this filter one project would be told the capabilities of all others.
 */
async function readProjectPermissionCatalog(projectId: string) {
  const [catalog, required, granted] = await Promise.all([
    db.select({ id: permissions.id, code: permissions.code }).from(permissions).orderBy(permissions.code),
    db.selectDistinct({ permissionId: apiServices.requiredPermissionId, projectId: apiServices.projectId }).from(apiServices).where(isNotNull(apiServices.requiredPermissionId)),
    db.selectDistinct({ permissionId: planPermissionGrants.permissionId, projectId: subscriptionPlans.projectId }).from(planPermissionGrants)
      .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, planPermissionGrants.planId)),
  ])
  const uses = [...required, ...granted]
  return catalog.filter(({ id }) => {
    const scopes = uses.filter((use) => use.permissionId === id).map((use) => use.projectId)
    return scopes.includes(projectId) || (scopes.length > 0 && scopes.every((scope) => scope === null))
  })
}

/** What a ProfileHub user may use in one project. Plans of other projects are never mentioned. */
export async function readProjectEntitlements(projectId: string, subject: string) {
  const issuer = getProfileHubIssuer()
  if (!issuer) return null
  const [identity] = await db.select({ userId: account.userId, ...suspensionState }).from(account).innerJoin(user, eq(user.id, account.userId))
    .where(and(eq(account.providerId, PROFILEHUB_PROVIDER_ID), eq(account.accountId, subject))).limit(1)
  if (!identity) {
    const defaults = orderPlanCandidates([], await readDefaultPlans(db), projectId)
    return { issuer, subject, linked: false, suspended: false, plans: defaults.map(presentPlan), permissions: [] }
  }
  if (identity.suspendedAt || identity.accountDisabled) return { issuer, subject, linked: true, suspended: true, plans: [], permissions: [] }
  const [plans, permissionSet, catalog] = await Promise.all([
    readPlanCandidates(db, identity.userId, projectId),
    resolveUserPermissions(db, identity.userId),
    readProjectPermissionCatalog(projectId),
  ])
  return { issuer, subject, linked: true, suspended: false, plans: plans.map(presentPlan), permissions: catalog.filter((permission) => hasPermission(permissionSet, permission.id, projectId)).map((permission) => permission.code) }
}
