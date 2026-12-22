import { betterAuth } from 'better-auth'
import { PROFILEHUB_PROVIDER_ID, getProfileHubOAuthConfig, installProfileHubFetchRouter } from '@/lib/profilehub-oauth'
import type { GenericOAuthConfig } from 'better-auth/plugins/generic-oauth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError } from 'better-auth/api'
import { emailOTP, genericOAuth, twoFactor } from 'better-auth/plugins'
import { passkey } from '@better-auth/passkey'
import { headers } from 'next/headers'
import { db } from '@/lib/db'
import { allTables } from '@/lib/db/schema'
import { AFDIAN_PROVIDER_ID, afdianOAuthRedirectUri, exchangeAfdianOAuthCode, isAfdianOAuthConfigured } from '@/lib/afdian-oauth'
import { sendVerificationEmail, sendEmailChangeVerification } from '@/lib/email/verification'
import { sendPasswordResetEmail } from '@/lib/email/password-reset'
import { sendSecurityCode } from '@/lib/email/security-code'
import { AUTH_IP_ADDRESS_HEADERS, getAccountAuthPolicy } from '@/lib/account/auth-policy'
import { requireStrongSessionForAuthApi } from '@/lib/account/strong-session'
import { recordSecurityEventBestEffort } from '@/lib/account/security-events'
import { accountMaySignIn, endSessionIfDisabled } from '@/lib/account/disabled'
import { ACCOUNT_DISABLED_CODE, ACCOUNT_DISABLED_MESSAGE } from '@/lib/account/disabled-message'
import { refreshRolesAfterSignIn } from '@/lib/admin-role'
import { ensureDefaultApiKey } from '@/lib/api-keys'
import { codeDeliveryPlugin, deliverVerificationLink, trackCodeDelivery } from '@/lib/code-delivery-plugin'
import { strongAuthenticationPlugin } from '@/lib/auth-assurance-plugin'
import { CLOSED_AUTH_PATHS, signInMethodPolicyPlugin } from '@/lib/sign-in-method-policy-plugin'
import { getServiceBinding } from '#accesshub-platform-bindings'

function createAuth() {
const origins = [
  'http://localhost:3000',
  ...['V0_RUNTIME_URL', 'V0_DEV_APP_URL', 'V0_BUILD_URL', 'V0_SANDBOX_URL'].map((key) => process.env[key]).filter(Boolean).map((value) => value!.startsWith('http') ? value! : `https://${value}`),
  ...['VERCEL_URL', 'VERCEL_PROJECT_PRODUCTION_URL'].map((key) => process.env[key]).filter(Boolean).map((value) => value!.startsWith('http') ? value! : `https://${value}`),
]

const accountAuthPolicy = getAccountAuthPolicy()
const emailReady = accountAuthPolicy.emailEnabled
const baseURL = process.env.BETTER_AUTH_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : process.env.V0_RUNTIME_URL || 'http://localhost:3000')
const relyingParty = new URL(baseURL)
const profileHubOAuth = getProfileHubOAuthConfig()
if (profileHubOAuth?.discoveryUrl) {
  installProfileHubFetchRouter(profileHubOAuth.discoveryUrl, getServiceBinding('PROFILEHUB_EGRESS'))
}

return betterAuth({
  database: drizzleAdapter(db, { provider: 'pg', schema: allTables }),
  baseURL,
  disabledPaths: CLOSED_AUTH_PATHS,
  trustedOrigins: [...origins, relyingParty.origin],
  socialProviders: { github: { clientId: process.env.GITHUB_CLIENT_ID!, clientSecret: process.env.GITHUB_CLIENT_SECRET! } },
  // Trusted providers may be linked by a signed-in user although their email is
  // unverified. Nothing is ever linked by email: disableImplicitLinking stays on.
  account: { accountLinking: { enabled: true, disableImplicitLinking: true, allowDifferentEmails: true, trustedProviders: [AFDIAN_PROVIDER_ID, PROFILEHUB_PROVIDER_ID] } },
  session: { freshAge: accountAuthPolicy.freshSessionMaxAgeSeconds },
  rateLimit: accountAuthPolicy.rateLimit,
  databaseHooks: {
    user: {
      create: {
        after: async (createdUser) => {
          await ensureDefaultApiKey(createdUser.id)
        },
      },
    },
    session: {
      create: {
        // Every sign-in method creates its session through these hooks.
        before: async ({ userId }) => {
          if (!(await accountMaySignIn(userId))) throw new APIError('FORBIDDEN', { code: ACCOUNT_DISABLED_CODE, message: ACCOUNT_DISABLED_MESSAGE })
        },
        after: async (current) => {
          await endSessionIfDisabled(current)
          await refreshRolesAfterSignIn(current.userId)
        },
      },
    },
  },
  emailAndPassword: {
    enabled: emailReady,
    requireEmailVerification: emailReady,
    autoSignIn: true,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: emailReady
      ? async ({ user, url }, _request) => {
          await sendPasswordResetEmail(user.email, url)
          await recordSecurityEventBestEffort({ actorId: user.id, action: 'account.password.reset_requested' })
        }
      : undefined,
    onPasswordReset: async ({ user }, _request) => {
      await recordSecurityEventBestEffort({ actorId: user.id, action: 'account.password.reset_completed' })
    },
  },
  emailVerification: {
    sendVerificationEmail: emailReady
      ? async ({ user, url }, request) => {
          await deliverVerificationLink(() => hasSession(request), async () => {
            await sendVerificationEmail(user.email, url)
            await recordSecurityEventBestEffort({ actorId: user.id, action: 'account.email.verification_sent' })
          })
        }
      : undefined,
    sendOnSignUp: false,
    autoSignInAfterVerification: true,
    expiresIn: 3600,
    afterEmailVerification: async (user, _request) => {
      await recordSecurityEventBestEffort({ actorId: user.id, action: 'account.email.verified' })
    },
  },
  user: {
    changeEmail: {
      enabled: emailReady,
      sendChangeEmailConfirmation: emailReady
        ? async ({ user, newEmail, url }, _request) => {
            await sendEmailChangeVerification(user.email, url)
            await recordSecurityEventBestEffort({
              actorId: user.id,
              action: 'account.email.change_requested',
              detail: `new_email_domain:${newEmail.split('@')[1] ?? 'unknown'}`,
            })
          }
        : undefined,
    },
  },
  plugins: [
    ...(emailReady ? [emailOTP({
      disableSignUp: false,
      sendVerificationOnSignUp: true,
      otpLength: 6,
      expiresIn: 600,
      allowedAttempts: 5,
      async sendVerificationOTP({ email, otp, type }, ctx) {
        // Other types only send to existing accounts, so their failures stay in the log.
        await trackCodeDelivery(type === 'sign-in' ? ctx?.request : undefined, () => sendSecurityCode(email, otp, type))
      },
    })] : []),
    passkey({ rpID: relyingParty.hostname, rpName: 'AccessHub', origin: relyingParty.origin }),
    twoFactor({
      issuer: 'AccessHub',
      allowPasswordless: true,
      ...(emailReady ? { otpOptions: { async sendOTP({ user, otp }, ctx) { await trackCodeDelivery(ctx?.request, () => sendSecurityCode(user.email, otp, 'mfa')) } } } : {}),
    }),
    strongAuthenticationPlugin(),
    codeDeliveryPlugin(),
    signInMethodPolicyPlugin({ requireStrongSession: requireStrongSessionForAuthApi }),
    ...((isAfdianOAuthConfigured() || profileHubOAuth) ? [genericOAuth({ config: [
    ...(profileHubOAuth ? [profileHubOAuth] : []),
    ...(isAfdianOAuthConfigured() ? [{
    providerId: AFDIAN_PROVIDER_ID,
    name: '爱发电',
    clientId: process.env.AFDIAN_OAUTH_CLIENT_ID!,
    clientSecret: process.env.AFDIAN_OAUTH_CLIENT_SECRET!,
    authorizationUrl: 'https://afdian.com/oauth2/authorize',
    redirectURI: afdianOAuthRedirectUri(),
    scopes: ['basic'],
    pkce: false,
    disableSignUp: true,
    getToken: async ({ code, redirectURI }) => {
      const identity = await exchangeAfdianOAuthCode(code, redirectURI)
      return { accessToken: identity.userId, tokenType: 'Bearer', scopes: ['basic'] }
    },
    getUserInfo: async (tokens) => tokens.accessToken ? ({ id: tokens.accessToken, name: '爱发电用户', emailVerified: false }) : null,
    accountSubject: ({ profile }) => String(profile.id || ''),
    } satisfies GenericOAuthConfig] : []),
    ] })] : []),
  ],
  advanced: {
    ipAddress: { ipAddressHeaders: [...AUTH_IP_ADDRESS_HEADERS] },
    ...(process.env.NODE_ENV === 'development'
      ? { defaultCookieAttributes: { sameSite: 'none' as const, secure: true } }
      : {}),
  },
})

}

let authInstance: ReturnType<typeof createAuth> | undefined
let authInstanceCreatedAt = 0
const AUTH_INSTANCE_TTL_MS = 60 * 1000

function getAuth() {
  // Generic OAuth performs discovery during initialization. Workers only allow
  // outbound I/O inside a request, so do not initialize at module evaluation.
  // Refresh periodically so a transient discovery failure cannot leave a warm
  // isolate without the provider for the rest of its lifetime.
  const now = Date.now()
  if (!authInstance || now - authInstanceCreatedAt >= AUTH_INSTANCE_TTL_MS) {
    authInstance = createAuth()
    authInstanceCreatedAt = now
  }
  return authInstance
}

export const auth = {
  handler(request: Request) { return getAuth().handler(request) },
  get api() { return getAuth().api },
  get $context() { return getAuth().$context },
  get options() { return getAuth().options },
}

async function hasSession(request: Request | undefined): Promise<boolean> {
  return Boolean(request && await auth.api.getSession({ headers: request.headers }))
}

export async function getSession() { return auth.api.getSession({ headers: await headers() }) }
