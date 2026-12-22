import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import type { db as Database } from './db/index.ts'
import { activityLogs, user } from './db/schema.ts'

type Executor = Pick<typeof Database, 'select'>

/** Two independent states: an administrator paused the user here, or ProfileHub disabled the account. Neither lifts the other. */
export const suspensionState = {
  suspendedAt: user.suspendedAt,
  // Written out: Drizzle drops table names from columns in queries without a join.
  accountDisabled: sql<boolean>`exists (select 1 from "account" "linked" where "linked"."userId" = "user"."id" and "linked"."disabledAt" is not null)`,
}

export class UserSuspendedError extends Error {
  readonly code: 'user_suspended' | 'account_disabled'

  constructor(code: UserSuspendedError['code']) {
    super(code === 'account_disabled' ? '账号已在 ProfileHub 停用。恢复后，请使用 ProfileHub 重新登录。' : '你的 API 调用和兑换已被管理员暂停，如有疑问请联系管理员。')
    this.code = code
  }
}

export function rejectSuspended(state: { suspendedAt: Date | null; accountDisabled: boolean } | undefined) {
  if (state?.accountDisabled) throw new UserSuspendedError('account_disabled')
  if (state?.suspendedAt) throw new UserSuspendedError('user_suspended')
}

export async function assertNotSuspended(executor: Executor, userId: string) {
  const [owner] = await executor.select(suspensionState).from(user).where(eq(user.id, userId)).limit(1)
  rejectSuspended(owner)
}

export function parseSuspensionInput(input: Record<string, unknown>): { ok: true; value: { suspended: boolean; reason: string } } | { ok: false; error: string } {
  if (typeof input.suspended !== 'boolean') return { ok: false, error: '请指定暂停或恢复' }
  const reason = String(input.reason || '').trim()
  if (reason.length < 4 || reason.length > 240) return { ok: false, error: '请填写 4–240 字的原因' }
  return { ok: true, value: { suspended: input.suspended, reason } }
}

/** Pauses or resumes API calls and redemptions, with the audit entry. Keys, plans and Credits are kept. */
export async function setUserSuspended({ actorId, userId, suspended, reason }: { actorId: string; userId: string; suspended: boolean; reason: string }) {
  const { db } = await import('./db/index.ts')
  return db.transaction(async (tx) => {
    const [target] = await tx.select({ suspendedAt: user.suspendedAt }).from(user).where(eq(user.id, userId)).for('update').limit(1)
    if (!target) return null
    if (Boolean(target.suspendedAt) === suspended) return { suspendedAt: target.suspendedAt }
    const now = new Date()
    const suspendedAt = suspended ? now : null
    await tx.update(user).set({ suspendedAt, updatedAt: now }).where(eq(user.id, userId))
    await tx.insert(activityLogs).values({ id: randomUUID(), actorId, action: suspended ? 'user.suspended' : 'user.resumed', resourceType: 'user', resourceId: userId, detail: reason })
    return { suspendedAt }
  })
}
