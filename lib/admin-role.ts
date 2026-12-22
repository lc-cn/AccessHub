import { decodeJwt } from 'jose'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type * as schema from './db/schema.ts'
import { account, user } from './db/schema.ts'
import { getProfileHubAdminRole, getProfileHubIssuer, getProfileHubOAuthConfig, installProfileHubFetchRouter, PROFILEHUB_PROVIDER_ID } from './profilehub-oauth.ts'

type Database = Pick<NodePgDatabase<typeof schema>, 'select'>
type Identity = typeof account.$inferSelect

/** How soon a role taken away in ProfileHub stops working here. */
const RECHECK_AFTER_MS = 60_000
/** How long administrators keep working while ProfileHub cannot be reached. */
const TRUSTED_FOR_MS = 60 * 60_000
/** After a failure, requests do not wait for ProfileHub again for this long. */
const RETRY_AFTER_MS = 15_000
const READ_TIMEOUT_MS = 2000
/** Longer, because the old refresh token may be used up even when no response arrives. */
const RENEW_TIMEOUT_MS = 5000

/**
 * `sign_in_again`: ProfileHub has not told us the roles, because the last
 * sign-in was before roles were asked for, or its tokens no longer work.
 * `unavailable`: ProfileHub could not be asked for too long.
 */
export type AdminState = 'admin' | 'denied' | 'sign_in_again' | 'unavailable'

let retryAt = 0

const age = (identity: Identity) => identity.rolesCheckedAt ? Date.now() - identity.rolesCheckedAt.getTime() : Infinity
const linkedIdentities = (userId: string) => and(eq(account.userId, userId), eq(account.providerId, PROFILEHUB_PROVIDER_ID), isNull(account.disabledAt))

/** The role shown for a user: the last one known. Never decides what a request may do. For queries that read "user" under its own name. */
export function shownRole() {
  const adminRole = getProfileHubAdminRole()
  if (!adminRole) return sql<string>`${user.role}`
  return sql<string>`case when exists (select 1 from ${account} a where a."userId" = "user"."id" and a."providerId" = ${PROFILEHUB_PROVIDER_ID} and a."disabledAt" is null and a."roleCodes" @> ${JSON.stringify([adminRole])}::jsonb) then 'admin' else 'user' end`
}

/** Whether the user is an administrator now, asking ProfileHub when its last answer is not recent. */
export async function readAdminState(database: Database, userId: string): Promise<AdminState> {
  const adminRole = getProfileHubAdminRole()
  if (!adminRole) return await hasLocalAdminRole(database, userId) ? 'admin' : 'denied'
  const states: AdminState[] = []
  for (const stored of await database.select().from(account).where(linkedIdentities(userId))) {
    const identity = age(stored) > RECHECK_AFTER_MS ? await refreshRoles(stored.id) : stored
    if (!identity) continue
    const state = age(identity) > TRUSTED_FOR_MS ? 'unavailable' : !identity.roleCodes ? 'sign_in_again' : identity.roleCodes.includes(adminRole) ? 'admin' : 'denied'
    if (state === 'admin') return state
    states.push(state)
  }
  return states.find((state) => state !== 'denied') ?? 'denied'
}

/**
 * The same for API calls, which must not wait for ProfileHub on behalf of
 * everyone: someone who is not known as an administrator is not asked about.
 */
export async function isKnownAdmin(database: Database, userId: string) {
  const adminRole = getProfileHubAdminRole()
  if (!adminRole) return hasLocalAdminRole(database, userId)
  const identities = await database.select({ roleCodes: account.roleCodes }).from(account).where(linkedIdentities(userId))
  return identities.some(({ roleCodes }) => roleCodes?.includes(adminRole)) && await readAdminState(database, userId) === 'admin'
}

/** A new sign-in brings new tokens, so an earlier answer no longer counts. It must not fail because of this. */
export async function refreshRolesAfterSignIn(userId: string) {
  if (!getProfileHubAdminRole()) return
  try {
    const { db } = await import('./db/index.ts')
    for (const { id } of await db.select({ id: account.id }).from(account).where(linkedIdentities(userId))) await refreshRoles(id, true)
  } catch (error) {
    console.error('[profilehub] roles not read after sign-in', error instanceof Error ? error.message : error)
  }
}

async function hasLocalAdminRole(database: Database, userId: string) {
  const [local] = await database.select({ role: user.role }).from(user).where(eq(user.id, userId)).limit(1)
  return local?.role === 'admin'
}

/**
 * Asks ProfileHub for the roles and stores them; returns the identity as it is
 * afterwards. The row stays locked meanwhile: a refresh token works only once,
 * and ProfileHub revokes all of them when one is used twice.
 */
async function refreshRoles(identityId: string, force = false): Promise<Identity | null> {
  // A connection of its own: the caller's may be shared with other queries.
  const { db } = await import('./db/index.ts')
  return db.transaction(async (tx) => {
    const [identity] = await tx.select().from(account).where(and(eq(account.id, identityId), isNull(account.disabledAt))).for('update').limit(1)
    if (!identity || Date.now() < retryAt || (!force && age(identity) <= RECHECK_AFTER_MS)) return identity ?? null
    const change: Partial<Identity> = {}
    try {
      change.roleCodes = await askRoles(identity, change)
      change.rolesCheckedAt = new Date()
    } catch (error) {
      // Not an answer about the user. Tokens received before the failure are kept.
      retryAt = Date.now() + RETRY_AFTER_MS
      console.error('[profilehub] roles cannot be read', error instanceof Error ? error.message : error)
    }
    if (Object.keys(change).length) await tx.update(account).set(change).where(eq(account.id, identity.id))
    return { ...identity, ...change }
  })
}

/** The role codes, or null when only a new sign-in can provide them. New tokens go into `renewed`. */
async function askRoles(identity: Identity, renewed: Partial<Identity>): Promise<string[] | null> {
  const expiresAt = identity.accessTokenExpiresAt?.getTime() ?? Infinity
  if (identity.accessToken && expiresAt > Date.now() + 10_000) {
    const answer = await readUserInfo(identity.accessToken, identity.accountId)
    if (answer !== 'rejected') return answer
  }
  if (!identity.refreshToken || !await renewTokens(identity.refreshToken, renewed)) return null
  const answer = await readUserInfo(renewed.accessToken!, identity.accountId)
  return answer === 'rejected' ? null : answer
}

async function request(path: string, timeout: number, init: RequestInit) {
  const issuer = getProfileHubIssuer()
  if (!issuer) throw new Error('ProfileHub is not configured')
  const { getServiceBinding } = await import('#accesshub-platform-bindings')
  installProfileHubFetchRouter(issuer, getServiceBinding('PROFILEHUB_EGRESS'))
  return fetch(new URL(path, issuer), { ...init, redirect: 'manual', signal: AbortSignal.timeout(timeout) })
}

/**
 * Whether ProfileHub issued the token to AccessHub for this user. UserInfo
 * answers with the roles of the application the token was issued to. ProfileHub
 * verifies the signature when it answers, so reading the claims is enough here.
 */
function isOwnToken(accessToken: string, subject: string) {
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(accessToken)) return false
  try {
    const { aud, sub } = decodeJwt(accessToken)
    const audience = [aud].flat()
    return sub === subject && audience.length === 1 && audience[0] === getProfileHubOAuthConfig()?.clientId
  } catch { return false }
}

async function readUserInfo(accessToken: string, subject: string): Promise<string[] | null | 'rejected'> {
  if (!isOwnToken(accessToken, subject)) return 'rejected'
  const response = await request('/oauth/userinfo', READ_TIMEOUT_MS, { headers: { authorization: `Bearer ${accessToken}` } })
  // About this token, unlike a timeout or a rate limit.
  if (response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status)) return 'rejected'
  if (!response.ok) throw new Error(`UserInfo returned ${response.status}`)
  const claims = await response.json() as { sub?: unknown; role_codes?: unknown }
  if (claims.sub !== subject) return 'rejected'
  // Missing when the token was issued without the `permissions` scope.
  if (claims.role_codes === undefined) return null
  if (!Array.isArray(claims.role_codes) || !claims.role_codes.every((code) => typeof code === 'string')) throw new Error('UserInfo has malformed role codes')
  return claims.role_codes
}

/** False when ProfileHub refuses the refresh token for good. */
async function renewTokens(refreshToken: string, renewed: Partial<Identity>) {
  const { clientId, clientSecret } = getProfileHubOAuthConfig() ?? {}
  if (!clientId || !clientSecret) throw new Error('ProfileHub is not configured')
  const response = await request('/oauth/token', RENEW_TIMEOUT_MS, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret }),
  })
  const body = await response.json().catch(() => null) as { error?: string; access_token?: string; refresh_token?: string; expires_in?: number } | null
  if (response.status === 400 && (body?.error === 'invalid_grant' || body?.error === 'invalid_scope')) return false
  if (!response.ok || !body?.access_token) throw new Error(`token refresh returned ${response.status}${body?.error ? ` ${body.error}` : ''}`)
  // The ID token is left alone: it records the last sign-in (see account/disabled.ts).
  renewed.accessToken = body.access_token
  renewed.accessTokenExpiresAt = body.expires_in ? new Date(Date.now() + body.expires_in * 1000) : null
  if (body.refresh_token) renewed.refreshToken = body.refresh_token
  return true
}
