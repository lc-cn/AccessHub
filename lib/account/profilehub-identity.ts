import { and, eq } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { account, user } from '../db/schema.ts'
import { PROFILEHUB_PROVIDER_ID } from '../profilehub-oauth.ts'
import { recordSecurityEventBestEffort } from './security-events.ts'

type Identity = {
  user: { id?: string; email?: string | null; emailVerified?: boolean }
  source: { action: string; oauth?: { providerId: string; profile?: Record<string, unknown> } }
}

/**
 * Decides whether a ProfileHub identity may be attached to an existing user.
 * Better Auth asks before every link, whether the user is signed in or was
 * found by email, and also when a signed-in user confirms their identity again.
 *
 * Accounts from before ProfileHub are claimed once, by the identity whose
 * verified email equals their own verified email. Administrators are excluded:
 * they are linked by hand, see docs/operations-runbook.md.
 */
export async function validateProfileHubIdentity({ user: identity, source }: Identity): Promise<{ error: string } | undefined> {
  if (source.action !== 'link-account' || source.oauth?.providerId !== PROFILEHUB_PROVIDER_ID) return
  if (!identity.id) return { error: 'account_not_linked' }
  const linked = await db.select({ subject: account.accountId }).from(account).where(and(eq(account.userId, identity.id), eq(account.providerId, PROFILEHUB_PROVIDER_ID)))
  if (linked.length) return linked.some(({ subject }) => subject === source.oauth?.profile?.sub) ? undefined : { error: 'profilehub_account_mismatch' }

  const [owner] = await db.select({ role: user.role, email: user.email, emailVerified: user.emailVerified }).from(user).where(eq(user.id, identity.id)).limit(1)
  if (!owner || owner.role === 'admin' || !owner.emailVerified || !identity.emailVerified || owner.email.toLowerCase() !== identity.email?.toLowerCase()) {
    return { error: 'account_not_linked' }
  }
  await recordSecurityEventBestEffort({ actorId: identity.id, action: 'account.identity.linked', detail: PROFILEHUB_PROVIDER_ID })
}
