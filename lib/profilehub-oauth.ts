import type { GenericOAuthConfig } from 'better-auth/plugins/generic-oauth'

type FetchBinding = { fetch(request: Request): Promise<Response> }

let profileHubTransportInstalled = false

export const PROFILEHUB_PROVIDER_ID = 'profilehub'

export function createProfileHubFetchRouter(
  issuer: string,
  binding: FetchBinding,
  fallback: typeof fetch,
): typeof fetch {
  const issuerOrigin = new URL(issuer).origin
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request && init === undefined ? input : new Request(input, init)
    if (new URL(request.url).origin === issuerOrigin) return binding.fetch(request)
    return fallback(input, init)
  }) as typeof fetch
}

export function installProfileHubFetchRouter(issuer: string, binding: FetchBinding | null): void {
  if (!binding || profileHubTransportInstalled) return
  globalThis.fetch = createProfileHubFetchRouter(issuer, binding, globalThis.fetch.bind(globalThis))
  profileHubTransportInstalled = true
}

/** The issuer as ProfileHub states it in its tokens: without a trailing slash. */
export function getProfileHubIssuer(env: Record<string, string | undefined> = process.env) {
  return env.PROFILEHUB_ISSUER_URL?.trim().replace(/\/+$/, '') || null
}

/** Where users add and remove their passkeys; null when ProfileHub is not configured. */
export function getProfileHubSecurityUrl(env: Record<string, string | undefined> = process.env) {
  return getProfileHubOAuthConfig(env) ? `${getProfileHubIssuer(env)}/profile?tab=security` : null
}

/**
 * The code of the ProfileHub role that makes a user an administrator here.
 * Null keeps the local `user.role`. Names can be changed there; codes cannot.
 */
export function getProfileHubAdminRole(env: Record<string, string | undefined> = process.env) {
  return env.PROFILEHUB_ADMIN_ROLE?.trim() || null
}

/** Signs the user out of ProfileHub, after a confirmation there, and returns to the login page. */
export function getProfileHubSignOutUrl(env: Record<string, string | undefined> = process.env) {
  const config = getProfileHubOAuthConfig(env)
  if (!config?.postLogoutRedirectURI) return null
  const url = new URL('/oauth/logout', getProfileHubIssuer(env)!)
  url.search = new URLSearchParams({ client_id: config.clientId!, post_logout_redirect_uri: config.postLogoutRedirectURI }).toString()
  return url.toString()
}

export function getProfileHubOAuthConfig(env: Record<string, string | undefined> = process.env): GenericOAuthConfig | null {
  const issuer = getProfileHubIssuer(env)
  const clientId = env.PROFILEHUB_CLIENT_ID?.trim()
  const clientSecret = env.PROFILEHUB_CLIENT_SECRET?.trim()
  if (!issuer && !clientId && !clientSecret) return null
  if (!issuer || !clientId || !clientSecret) throw new Error('ProfileHub OAuth 需要配置 PROFILEHUB_ISSUER_URL、PROFILEHUB_CLIENT_ID、PROFILEHUB_CLIENT_SECRET')
  const url = new URL(issuer)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('PROFILEHUB_ISSUER_URL 必须为 HTTPS 根地址（本地回环地址允许 HTTP）')
  }
  return {
    providerId: PROFILEHUB_PROVIDER_ID,
    name: 'ProfileHub',
    clientId,
    clientSecret,
    discoveryUrl: `${issuer}/.well-known/openid-configuration`,
    requireIdTokenVerification: true,
    pkce: true,
    // ProfileHub refuses a sign-in that asks for a scope the client may not use.
    scopes: ['openid', 'profile', 'email', 'offline_access', ...(getProfileHubAdminRole(env) ? ['permissions'] : [])],
    ...(env.BETTER_AUTH_URL ? { postLogoutRedirectURI: new URL('/login', env.BETTER_AUTH_URL).toString() } : {}),
  }
}
