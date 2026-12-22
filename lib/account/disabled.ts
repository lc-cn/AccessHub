import { randomUUID } from 'node:crypto'
import { decodeJwt } from 'jose'
import { and, eq, isNotNull, isNull, lt, or } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { account, activityLogs, session, user } from '../db/schema.ts'
import { PROFILEHUB_PROVIDER_ID } from '../profilehub-oauth.ts'

/** Whether ProfileHub signed the user in after `disabledAt`, so the account was restored since. Better Auth verified the token before storing it. */
function signedInAfter(idToken: string | null, disabledAt: Date) {
  if (!idToken) return false
  try { return (decodeJwt(idToken).iat ?? 0) * 1000 > disabledAt.getTime() } catch { return false }
}

/**
 * Applies a verified ProfileHub notice; safe to repeat. Sessions up to
 * `occurredAt` end. When the account was disabled or deleted, all sessions end
 * and API keys stop working until the user signs in with ProfileHub again,
 * unless that has already happened and the notice is late.
 */
export async function applyAccountNotice({ subject, occurredAt, disabled }: { subject: string; occurredAt: Date; disabled: boolean }) {
  await db.transaction(async (tx) => {
    const identity = and(eq(account.providerId, PROFILEHUB_PROVIDER_ID), eq(account.accountId, subject))
    const [linked] = await tx.select({ id: account.id, userId: account.userId, idToken: account.idToken }).from(account).where(identity).for('update').limit(1)
    if (!linked) return
    // Waits for sign-ins that are inserting a session, so the deletes below see it.
    await tx.select({ id: user.id }).from(user).where(eq(user.id, linked.userId)).for('update')
    if (!disabled || signedInAfter(linked.idToken, occurredAt)) {
      // `occurredAt` has whole seconds: a session of that same second may be older.
      await tx.delete(session).where(and(eq(session.userId, linked.userId), lt(session.createdAt, new Date(occurredAt.getTime() + 1000))))
      return
    }
    const [marked] = await tx.update(account).set({ disabledAt: occurredAt })
      .where(and(eq(account.id, linked.id), or(isNull(account.disabledAt), lt(account.disabledAt, occurredAt)))).returning({ id: account.id })
    await tx.delete(session).where(eq(session.userId, linked.userId))
    if (marked) await tx.insert(activityLogs).values({ id: randomUUID(), action: 'user.account_disabled', resourceType: 'user', resourceId: linked.userId, detail: 'ProfileHub 停用了此账号' })
  })
}

/**
 * Whether the user may have a session. A ProfileHub sign-in newer than the
 * notice lifts it here; every other sign-in method stays refused.
 */
export async function accountMaySignIn(userId: string) {
  const readDisabled = () => db.select({ id: account.id, idToken: account.idToken, disabledAt: account.disabledAt }).from(account).where(and(eq(account.userId, userId), isNotNull(account.disabledAt)))
  const disabled = await readDisabled()
  if (!disabled.length) return true
  for (const { id, idToken, disabledAt } of disabled) {
    if (!disabledAt || !signedInAfter(idToken, disabledAt)) return false
    // Compares the time, so that a newer notice arriving meanwhile stays in force.
    const [lifted] = await db.update(account).set({ disabledAt: null }).where(and(eq(account.id, id), eq(account.disabledAt, disabledAt))).returning({ id: account.id })
    if (lifted) await db.insert(activityLogs).values({ id: randomUUID(), actorId: userId, action: 'user.account_restored', resourceType: 'user', resourceId: userId, detail: '通过 ProfileHub 重新登录' })
  }
  return (await readDisabled()).length === 0
}

/** Closes the gap between checking a sign-in and storing its session. */
export async function endSessionIfDisabled(current: { id: string; userId: string }) {
  if (!(await accountMaySignIn(current.userId))) await db.delete(session).where(eq(session.id, current.id))
}
