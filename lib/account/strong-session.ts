import { APIError } from 'better-auth/api'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { session } from '@/lib/db/schema'
import { AccountError } from './errors.ts'
import { isRecentStrongAuthentication } from './strong-session-policy.ts'

export { isRecentStrongAuthentication } from './strong-session-policy.ts'

export async function requireStrongSession(current: { id: string }, now = new Date()): Promise<void> {
  const [record] = await db.select({ strongAuthAt: session.strongAuthAt }).from(session).where(eq(session.id, current.id)).limit(1)
  if (!record || !isRecentStrongAuthentication(record.strongAuthAt, now)) {
    throw new AccountError('strong_authentication_required', '此操作需要近期登录验证，请重新登录 ProfileHub。', 403)
  }
}

/** The same check for Better Auth endpoints, which only pass on their own error type. */
export async function requireStrongSessionForAuthApi(current: { id: string }): Promise<void> {
  try { await requireStrongSession(current) }
  catch (error) {
    if (error instanceof AccountError) throw new APIError('FORBIDDEN', { code: error.code, message: error.message })
    throw error
  }
}
