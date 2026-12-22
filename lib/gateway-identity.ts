import { and, eq } from 'drizzle-orm'

export const USER_ID_HEADER = 'x-accesshub-user-id'
export const SUBJECT_HEADER = 'x-accesshub-subject'
export const REQUEST_ID_HEADER = 'x-request-id'

/** Service codes listed in GATEWAY_IDENTITY_SERVICES are told who is calling. Off by default: an upstream may be a third party. */
export function forwardsIdentity(serviceCode: string, value = process.env.GATEWAY_IDENTITY_SERVICES) {
  return (value ?? '').split(',').some((item) => item.trim().toLowerCase() === serviceCode.toLowerCase())
}

/**
 * Adds the caller's identity after request preparation, which never copies a
 * caller-supplied x-accesshub-* header. The subject is the ProfileHub `sub`
 * and is present only when the user has linked ProfileHub.
 */
export async function applyIdentityHeaders(headers: Headers, userId: string) {
  const [{ db }, { account }, { PROFILEHUB_PROVIDER_ID }] = await Promise.all([import('./db/index.ts'), import('./db/schema.ts'), import('./profilehub-oauth.ts')])
  const [identity] = await db.select({ subject: account.accountId }).from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, PROFILEHUB_PROVIDER_ID))).limit(1)
  headers.set(USER_ID_HEADER, userId)
  if (identity) headers.set(SUBJECT_HEADER, identity.subject)
}
