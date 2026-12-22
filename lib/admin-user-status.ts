import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { AccountError } from './account/errors.ts'
import { db } from './db/index.ts'
import { activityLogs, session, user } from './db/schema.ts'

export function parseUserStatusInput(input: Record<string, unknown>): { ok: true; value: { disabled: boolean; reason: string } } | { ok: false; error: string } {
  if (typeof input.disabled !== 'boolean') return { ok: false, error: '请指定停用或恢复' }
  const reason = String(input.reason || '').trim()
  if (reason.length < 4 || reason.length > 240) return { ok: false, error: '请填写 4–240 字的原因' }
  return { ok: true, value: { disabled: input.disabled, reason } }
}

/**
 * Disables or re-enables a user, with its audit entry. Disabling signs the user
 * out everywhere. API keys are kept but rejected while the user is disabled, so
 * re-enabling restores integrations; a leaked key must be revoked separately.
 */
export async function setUserDisabled({ actorId, userId, disabled, reason }: { actorId: string; userId: string; disabled: boolean; reason: string }) {
  if (actorId === userId) throw new AccountError('cannot_disable_self', '不能停用或恢复自己的账户。', 409)
  return db.transaction(async (tx) => {
    // Serialized, so that two administrators cannot disable each other.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('user.status'))`)
    const [actor] = await tx.select({ role: user.role, disabledAt: user.disabledAt }).from(user).where(eq(user.id, actorId)).limit(1)
    if (actor?.role !== 'admin' || actor.disabledAt) throw new AccountError('unauthorized', '无权操作', 403)
    const [target] = await tx.select({ disabledAt: user.disabledAt }).from(user).where(eq(user.id, userId)).for('update').limit(1)
    if (!target) return null
    if (Boolean(target.disabledAt) === disabled) return { disabledAt: target.disabledAt }
    const now = new Date()
    const disabledAt = disabled ? now : null
    await tx.update(user).set({ disabledAt, updatedAt: now }).where(eq(user.id, userId))
    if (disabled) await tx.delete(session).where(eq(session.userId, userId))
    await tx.insert(activityLogs).values({ id: randomUUID(), actorId, action: disabled ? 'user.disabled' : 'user.enabled', resourceType: 'user', resourceId: userId, detail: reason })
    return { disabledAt }
  })
}
