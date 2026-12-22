import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { PROFILEHUB_PROVIDER_ID } from './profilehub-oauth.ts'

/**
 * Sign-in methods move to ProfileHub. Existing passkeys, authenticators and
 * GitHub identities keep working, but none can be added here any more. The
 * TOTP secret and new backup codes are not handed out to a signed-in session
 * either: with them, a session could pass its own strong authentication.
 * A ProfileHub identity stays linked, because notices about a disabled account
 * reach the user through it.
 */
export const CLOSED_AUTH_PATHS = [
  '/passkey/generate-register-options',
  '/passkey/verify-registration',
  '/two-factor/enable',
  '/two-factor/get-totp-uri',
  '/two-factor/generate-backup-codes',
]

/** Second-factor steps of a sign-in. With a session they would enrol the factor instead. */
const SIGNED_OUT_ONLY_PATHS = new Set(['/two-factor/send-otp', '/two-factor/verify-otp', '/two-factor/verify-totp'])

/** Where Better Auth also takes tokens straight from the request instead of the ProfileHub callback. */
const PROVIDER_TOKEN_PATHS = new Set(['/sign-in/social', '/link-social'])

/** Changes to how an account is signed in to; these need a recent strong authentication. */
const STRONG_SESSION_PATHS = new Set(['/link-social', '/unlink-account', '/passkey/delete-passkey', '/two-factor/disable'])

export const PROFILEHUB_IDENTITY_REQUIRED = 'PROFILEHUB_IDENTITY_REQUIRED'

type Options = { requireStrongSession(session: { id: string }): Promise<void> }

export function signInMethodPolicyPlugin({ requireStrongSession }: Options) {
  return {
    id: 'accesshub-sign-in-method-policy',
    hooks: {
      before: [{
        matcher(context: { path?: string }) {
          return SIGNED_OUT_ONLY_PATHS.has(context.path ?? '') || PROVIDER_TOKEN_PATHS.has(context.path ?? '') || STRONG_SESSION_PATHS.has(context.path ?? '')
        },
        handler: createAuthMiddleware(async (ctx) => {
          if (PROVIDER_TOKEN_PATHS.has(ctx.path) && ctx.body?.provider === PROFILEHUB_PROVIDER_ID && ctx.body.idToken) {
            throw new APIError('FORBIDDEN', { code: 'PROVIDER_TOKEN_REFUSED', message: '请通过 ProfileHub 登录页面登录。' })
          }
          if (ctx.path === '/sign-in/social') return
          const current = await getSessionFromCtx(ctx)
          // Without a session the endpoints do their own checks.
          if (!current) return
          if (SIGNED_OUT_ONLY_PATHS.has(ctx.path)) {
            throw new APIError('FORBIDDEN', { code: 'SIGN_IN_METHOD_RETIRED', message: '双重验证请在 ProfileHub 设置。' })
          }
          if (ctx.path === '/link-social' && ctx.body?.provider === 'github') {
            throw new APIError('FORBIDDEN', { code: 'SIGN_IN_METHOD_RETIRED', message: '请改为绑定 ProfileHub，GitHub 不再支持新增绑定。' })
          }
          if (ctx.path === '/unlink-account') {
            const identities = await ctx.context.internalAdapter.findAccounts(current.user.id)
            if (identities.some(({ id, providerId }) => id === ctx.body?.accountId && providerId === PROFILEHUB_PROVIDER_ID)) {
              throw new APIError('FORBIDDEN', { code: PROFILEHUB_IDENTITY_REQUIRED, message: 'ProfileHub 是统一账号，绑定后不能自行解除。如果绑错了账号，请联系管理员。' })
            }
          }
          await requireStrongSession(current.session)
        }),
      }],
    },
  }
}
