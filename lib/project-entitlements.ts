import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { account, permissions } from '@/lib/db/schema'
import { hasPermission, resolveUserPermissions } from '@/lib/permissions'
import { readDefaultPlans, readPlanCandidates } from '@/lib/plan-policies'
import { orderPlanCandidates, type PlanPolicy } from '@/lib/plan-scopes'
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

/** What a ProfileHub user may use in one project. Plans of other projects are never mentioned. */
export async function readProjectEntitlements(projectId: string, subject: string) {
  const issuer = getProfileHubIssuer()
  if (!issuer) return null
  const [identity] = await db.select({ userId: account.userId }).from(account)
    .where(and(eq(account.providerId, PROFILEHUB_PROVIDER_ID), eq(account.accountId, subject))).limit(1)
  if (!identity) {
    const defaults = orderPlanCandidates([], await readDefaultPlans(db), projectId)
    return { issuer, subject, linked: false, plans: defaults.map(presentPlan), permissions: [] }
  }
  const [plans, permissionSet, catalog] = await Promise.all([
    readPlanCandidates(db, identity.userId, projectId),
    resolveUserPermissions(db, identity.userId),
    db.select({ id: permissions.id, code: permissions.code }).from(permissions).orderBy(permissions.code),
  ])
  return { issuer, subject, linked: true, plans: plans.map(presentPlan), permissions: catalog.filter((permission) => hasPermission(permissionSet, permission.id, projectId)).map((permission) => permission.code) }
}
