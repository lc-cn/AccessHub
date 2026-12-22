import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import { recordActivity } from '@/lib/activity-log'
import { db } from '@/lib/db'
import { permissions, planPermissionGrants, subscriptionPlans } from '@/lib/db/schema'

/** Replaces the API benefits that come with a plan. Subscribers gain or lose them at once. */
export async function setPlanBenefits(planId: string, permissionIds: string[], actorId: string) {
  const [plan] = await db.select({ name: subscriptionPlans.name }).from(subscriptionPlans).where(eq(subscriptionPlans.id, planId)).limit(1)
  if (!plan) return { ok: false as const, status: 404, error: '订阅计划不存在' }
  const chosen = permissionIds.length ? await db.select({ id: permissions.id, code: permissions.code }).from(permissions).where(inArray(permissions.id, permissionIds)) : []
  if (chosen.length !== permissionIds.length) return { ok: false as const, status: 400, error: '包含不存在的 API 权益' }
  await db.transaction(async (tx) => {
    await tx.delete(planPermissionGrants).where(eq(planPermissionGrants.planId, planId))
    if (chosen.length) await tx.insert(planPermissionGrants).values(chosen.map((permission) => ({ id: randomUUID(), planId, permissionId: permission.id })))
  })
  await recordActivity({ actorId, action: 'plan.benefits_updated', resourceType: 'subscription_plan', resourceId: planId, detail: `${plan.name}: ${chosen.map((permission) => permission.code).sort().join(', ') || '-'}` })
  return { ok: true as const, permissionIds: chosen.map((permission) => permission.id) }
}
