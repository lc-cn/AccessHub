import { headers } from 'next/headers'
import { eq } from 'drizzle-orm'
import { readAdminState } from '@/lib/admin-role'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'
import { user } from '@/lib/db/schema'
import { getProfileHubAdminRole } from '@/lib/profilehub-oauth'

/**
 * The single administrator-authentication seam for every management route.
 * The first-account bootstrap is intentionally retained for fresh installations;
 * after an administrator exists, every other account is denied by default.
 * It does not apply when ProfileHub decides who is an administrator.
 */
export async function requireAdminActor() {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user) return null
  if (await readAdminState(db, session.user.id) === 'admin') return session.user.id
  if (getProfileHubAdminRole()) return null
  const [existingAdmin] = await db.select({ id: user.id }).from(user).where(eq(user.role, 'admin')).limit(1)
  if (existingAdmin) return null
  await db.update(user).set({ role: 'admin' }).where(eq(user.id, session.user.id))
  return session.user.id
}
