import { and, eq, gt, lt, lte, or, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { redeemAttempts } from '@/lib/db/schema'

export const MAX_REDEEM_MISSES = 10
export const REDEEM_WINDOW_MS = 15 * 60_000

/**
 * Limits how many wrong codes one account can try. The count belongs to the
 * signed-in account and not to an address or a code, so nobody can use it up
 * for someone else. The attempt is counted before the code is looked up, which
 * keeps parallel requests within the limit; call `release` when it was no miss.
 */
export async function limitRedeemMisses(userId: string, now = new Date()) {
  const ended = lte(redeemAttempts.windowStartedAt, new Date(now.getTime() - REDEEM_WINDOW_MS))
  const [counted] = await db.insert(redeemAttempts).values({ userId, windowStartedAt: now, misses: 1 }).onConflictDoUpdate({
    target: redeemAttempts.userId,
    set: { misses: sql`case when ${ended} then 1 else ${redeemAttempts.misses} + 1 end`, windowStartedAt: sql`case when ${ended} then excluded."windowStartedAt" else ${redeemAttempts.windowStartedAt} end` },
    setWhere: or(ended, lt(redeemAttempts.misses, MAX_REDEEM_MISSES)),
  }).returning({ windowStartedAt: redeemAttempts.windowStartedAt })
  if (counted) return { ok: true as const, release: () => releaseAttempt(userId, counted.windowStartedAt) }

  const [current] = await db.select({ windowStartedAt: redeemAttempts.windowStartedAt }).from(redeemAttempts).where(eq(redeemAttempts.userId, userId)).limit(1)
  const seconds = Math.max(1, Math.ceil(((current?.windowStartedAt.getTime() ?? now.getTime()) + REDEEM_WINDOW_MS - now.getTime()) / 1000))
  return { ok: false as const, response: NextResponse.json(
    { error: `输错兑换码的次数太多，请 ${Math.ceil(seconds / 60)} 分钟后再试。兑换码没有被使用。`, code: 'too_many_attempts' },
    { status: 429, headers: { 'cache-control': 'no-store, private', 'retry-after': String(seconds) } },
  ) }
}

/** An attempt belongs to its window: a later one must not gain from it. Failing to give an attempt back must not turn a finished redemption into an error. */
async function releaseAttempt(userId: string, windowStartedAt: Date) {
  await db.update(redeemAttempts).set({ misses: sql`${redeemAttempts.misses} - 1` }).where(and(eq(redeemAttempts.userId, userId), eq(redeemAttempts.windowStartedAt, windowStartedAt), gt(redeemAttempts.misses, 0)))
    .catch((error: unknown) => console.error('[redeem] failed to release an attempt', error instanceof Error ? error.message : error))
}
