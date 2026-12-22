import { createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { eq } from 'drizzle-orm'
import { decodeJwt } from 'jose'
import { db } from './db/index.ts'
import { session } from './db/schema.ts'
import { PROFILEHUB_PROVIDER_ID } from './profilehub-oauth.ts'

type StoredAccount = { providerId: string; userId: string; idToken?: string | null }

/** Who signed in at ProfileHub, and when, for the callback request being handled. */
const authentications = new WeakMap<Request, { userId: string; authenticatedAt: Date }>()

/**
 * Runs after Better Auth stored the tokens of a ProfileHub round trip. By then
 * it has checked the signature, issuer, audience and nonce of the ID token, and
 * that its subject belongs to this user. A refused round trip stores nothing.
 */
export async function rememberProfileHubAuthentication(account: StoredAccount, ctx: { request?: Request } | null) {
  if (account.providerId !== PROFILEHUB_PROVIDER_ID || !account.idToken || !ctx?.request) return
  const authTime = decodeJwt(account.idToken).auth_time
  if (typeof authTime !== 'number') return
  // The clocks of both servers may differ slightly; a time in the future would never count as recent.
  authentications.set(ctx.request, { userId: account.userId, authenticatedAt: new Date(Math.min(authTime * 1000, Date.now())) })
}

/**
 * Records on the session when its user last signed in at ProfileHub. That may be
 * long ago: ProfileHub only asks again when the request says `prompt=login`.
 */
export function strongAuthenticationPlugin() {
  return {
    id: 'accesshub-strong-authentication',
    hooks: {
      after: [{
        matcher(context: { path?: string }) { return context.path === '/callback/:id' },
        handler: createAuthMiddleware(async (ctx) => {
          const authentication = ctx.request && authentications.get(ctx.request)
          if (!authentication) return
          const current = ctx.context.newSession ?? await getSessionFromCtx(ctx)
          if (current?.user.id !== authentication.userId) return
          await db.update(session).set({ strongAuthAt: authentication.authenticatedAt, strongAuthMethod: PROFILEHUB_PROVIDER_ID }).where(eq(session.id, current.session.id))
        }),
      }],
    },
  }
}
