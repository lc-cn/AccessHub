import { APIError, createAuthMiddleware } from 'better-auth/api'

/**
 * Sign-in methods move to ProfileHub. Existing passkeys, authenticators and
 * GitHub identities keep working, but none can be added here any more.
 */
export const RETIRED_ENROLMENT_PATHS = [
  '/passkey/generate-register-options',
  '/passkey/verify-registration',
  '/two-factor/enable',
]

export function retiredSignInMethodsPlugin() {
  return {
    id: 'accesshub-retired-sign-in-methods',
    hooks: {
      before: [{
        matcher(context: { path?: string }) { return context.path === '/link-social' },
        handler: createAuthMiddleware(async (ctx) => {
          if (ctx.body?.provider === 'github') {
            throw new APIError('FORBIDDEN', { code: 'SIGN_IN_METHOD_RETIRED', message: '请改为绑定 ProfileHub，GitHub 不再支持新增绑定。' })
          }
        }),
      }],
    },
  }
}
