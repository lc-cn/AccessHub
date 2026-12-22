import { betterAuth } from 'better-auth'
import { PROFILEHUB_PROVIDER_ID, getProfileHubOAuthConfig, installProfileHubFetchRouter } from '@/lib/profilehub-oauth'
import type { GenericOAuthConfig } from 'better-auth/plugins/generic-oauth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError } from 'better-auth/api'
import { genericOAuth } from 'better-auth/plugins'
import { headers } from 'next/headers'
import { db } from '@/lib/db'
import { allTables } from '@/lib/db/schema'
import { AFDIAN_PROVIDER_ID, afdianOAuthRedirectUri, exchangeAfdianOAuthCode, isAfdianOAuthConfigured } from '@/lib/afdian-oauth'
import { AUTH_IP_ADDRESS_HEADERS, AUTH_RATE_LIMIT } from '@/lib/account/auth-policy'
import { requireStrongSessionForAuthApi } from '@/lib/account/strong-session'
import { validateProfileHubIdentity } from '@/lib/account/profilehub-identity'
import { accountMaySignIn, endSessionIfDisabled } from '@/lib/account/disabled'
import { ACCOUNT_DISABLED_CODE, ACCOUNT_DISABLED_MESSAGE } from '@/lib/account/disabled-message'
import { refreshRolesAfterSignIn } from '@/lib/admin-role'
import { ensureDefaultApiKey } from '@/lib/api-keys'
import { rememberProfileHubAuthentication, strongAuthenticationPlugin } from '@/lib/auth-assurance-plugin'
import { CLOSED_AUTH_PATHS, signInMethodPolicyPlugin } from '@/lib/sign-in-method-policy-plugin'
import { getServiceBinding } from '#accesshub-platform-bindings'

function createAuth() {
const origins = [
  'http://localhost:3000',
  ...['V0_RUNTIME_URL', 'V0_DEV_APP_URL', 'V0_BUILD_URL', 'V0_SANDBOX_URL'].map((key) => process.env[key]).filter(Boolean).map((value) => value!.startsWith('http') ? value! : `https://${value}`),
  ...['VERCEL_URL', 'VERCEL_PROJECT_PRODUCTION_URL'].map((key) => process.env[key]).filter(Boolean).map((value) => value!.startsWith('http') ? value! : `https://${value}`),
]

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
  // Trusted providers may be linked although their email is unverified: Afdian
  // states none, and a linked ProfileHub account confirms itself again this way.
  // validateProfileHubIdentity decides which ProfileHub links are new and allowed.
  account: { accountLinking: { enabled: true, requireLocalEmailVerified: true, allowDifferentEmails: true, trustedProviders: [AFDIAN_PROVIDER_ID, PROFILEHUB_PROVIDER_ID] } },
  user: { validateUserInfo: validateProfileHubIdentity },
  rateLimit: AUTH_RATE_LIMIT,
  databaseHooks: {
    account: {
      create: { after: rememberProfileHubAuthentication },
      update: { after: rememberProfileHubAuthentication },
    },
    user: {
      create: {
        after: async (createdUser) => {
          await ensureDefaultApiKey(createdUser.id)
        },
      },
    },
    session: {
      create: {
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
  plugins: [
    strongAuthenticationPlugin(),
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

export async function getSession() { return auth.api.getSession({ headers: await headers() }) }
