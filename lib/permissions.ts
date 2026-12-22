import { and, eq, isNotNull, or } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import * as schema from './db/schema.ts'
import { planEntitlements, planPermissionGrants, subscriptionPlans, user } from './db/schema.ts'
import { activeEntitlementOf } from './plan-policies.ts'
import { planCovers } from './plan-scopes.ts'

type Database = NodePgDatabase<typeof schema>

/** Permission IDs with the scopes of the plans that grant them; null is a shared plan. */
export type PermissionSet = { all: boolean; grants: Map<string, Set<string | null>> }

export function parsePermissionInput(body: Record<string, unknown>) {
  const code = String(body.code || '').trim().toLowerCase()
  const name = String(body.name || '').trim()
  const description = String(body.description || '').trim()
  const planIds = Array.isArray(body.planIds) ? [...new Set(body.planIds.map(String).map((item) => item.trim()).filter(Boolean))] : []
  if (!/^[a-z][a-z0-9._-]{2,127}$/.test(code)) return { ok: false, error: 'API 权益编码需为 3–128 位小写字母、数字、点、横线或下划线，且以字母开头' } as const
  if (!name || name.length > 80) return { ok: false, error: 'API 权益名称需为 1–80 个字符' } as const
  if (description.length > 500) return { ok: false, error: 'API 权益说明不能超过 500 个字符' } as const
  return { ok: true, value: { code, name, description, planIds } } as const
}

export async function resolveUserPermissions(database: Database, userId: string): Promise<PermissionSet> {
  const [account] = await database.select({ role: user.role }).from(user).where(eq(user.id, userId)).limit(1)
  if (account?.role === 'admin') return { all: true, grants: new Map() }

  const rows = await database.selectDistinct({ permissionId: planPermissionGrants.permissionId, projectId: subscriptionPlans.projectId })
    .from(planPermissionGrants)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, planPermissionGrants.planId))
    .leftJoin(planEntitlements, and(eq(planEntitlements.planId, planPermissionGrants.planId), activeEntitlementOf(userId, new Date())))
    .where(or(eq(subscriptionPlans.isDefault, true), isNotNull(planEntitlements.id)))
  const grants: PermissionSet['grants'] = new Map()
  for (const { permissionId, projectId } of rows) grants.set(permissionId, (grants.get(permissionId) ?? new Set()).add(projectId))
  return { all: false, grants }
}

/** Whether the user may call a service that belongs to `projectId` and requires this permission. */
export function hasPermission(permissionSet: PermissionSet, requiredPermissionId: string | null, projectId: string | null) {
  if (requiredPermissionId == null || permissionSet.all) return true
  return [...permissionSet.grants.get(requiredPermissionId) ?? []].some((scope) => planCovers(scope, projectId))
}
