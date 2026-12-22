import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { PROFILEHUB_PROVIDER_ID } from './profilehub-oauth.ts'

/**
 * ProfileHub is the only way to sign in. Better Auth's own password and email
 * endpoints are closed, and so is its unlinking, which would also remove the
 * ProfileHub identity through which notices about a disabled account arrive.
 */
export const CLOSED_AUTH_PATHS = [
  '/sign-up/email',
  '/sign-in/email',
  '/request-password-reset',
  '/reset-password',
  '/change-password',
  '/verify-password',
  '/send-verification-email',
  '/verify-email',
  '/change-email',
  '/unlink-account',
]

type Options = { requireStrongSession(session: { id: string }): Promise<void> }

export function signInMethodPolicyPlugin({ requireStrongSession }: Options) {
  return {
    id: 'accesshub-sign-in-method-policy',
    hooks: {
      before: [{
        matcher(context: { path?: string }) { return context.path === '/sign-in/social' || context.path === '/link-social' },
        handler: createAuthMiddleware(async (ctx) => {
          const isProfileHub = ctx.body?.provider === PROFILEHUB_PROVIDER_ID
          // A token handed in directly has no nonce, and linking with one skips the checks on the identity.
          if (ctx.body?.idToken) {
            throw new APIError('FORBIDDEN', { code: 'PROVIDER_TOKEN_REFUSED', message: '请通过 ProfileHub 登录页面登录。' })
          }
          if (ctx.path === '/sign-in/social' && !isProfileHub) {
            throw new APIError('FORBIDDEN', { code: 'SIGN_IN_METHOD_RETIRED', message: '请使用 ProfileHub 登录。' })
          }
          // Going to ProfileHub again is how a session gets its recent authentication.
          if (ctx.path !== '/link-social' || isProfileHub) return
          const current = await getSessionFromCtx(ctx)
          if (current) await requireStrongSession(current.session)
        }),
      }],
    },
  }
}
