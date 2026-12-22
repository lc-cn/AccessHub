import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { getProfileHubIssuer, getProfileHubOAuthConfig, installProfileHubFetchRouter } from './profilehub-oauth.ts'
import { getServiceBinding } from '#accesshub-platform-bindings'

const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout'
const DISABLING_EVENTS = [
  'https://schemas.openid.net/secevent/risc/event-type/account-disabled',
  'https://schemas.openid.net/secevent/risc/event-type/account-purged',
]
// ProfileHub gives up after 5 seconds, and discovery and keys are two requests.
const FETCH_TIMEOUT_MS = 2000

export type AccountNotice = { subject: string; occurredAt: Date; disabled: boolean }

/** The token itself is wrong, so sending it again cannot help. Any other error is worth a retry. */
export class InvalidNoticeError extends Error {}

const REJECTED = [errors.JWTInvalid, errors.JWTExpired, errors.JWTClaimValidationFailed, errors.JWSInvalid, errors.JWSSignatureVerificationFailed, errors.JOSEAlgNotAllowed, errors.JOSENotSupported]

/** Verifies an OIDC Back-Channel Logout token as described in docs/profilehub-oidc.md. */
export async function verifyAccountNotice(token: string, { issuer, clientId, keys }: { issuer: string; clientId: string; keys: JWTVerifyGetKey }): Promise<AccountNotice> {
  const { payload } = await jwtVerify(token, keys, {
    issuer, audience: clientId, algorithms: ['RS256'], typ: 'logout+jwt', clockTolerance: 30,
    requiredClaims: ['sub', 'iat', 'exp', 'jti', 'toe', 'events'],
  }).catch((error: unknown) => {
    if (REJECTED.some((type) => error instanceof type)) throw new InvalidNoticeError((error as Error).message)
    throw error
  })
  const { sub, toe, events } = payload
  if ('nonce' in payload) throw new InvalidNoticeError('nonce is not allowed')
  if (!sub) throw new InvalidNoticeError('sub is empty')
  if (!Number.isSafeInteger(toe) || (toe as number) <= 0) throw new InvalidNoticeError('toe is not a time')
  if (!events || typeof events !== 'object' || !Object.hasOwn(events, LOGOUT_EVENT)) throw new InvalidNoticeError('not a logout event')
  return { subject: sub, occurredAt: new Date((toe as number) * 1000), disabled: DISABLING_EVENTS.some((event) => Object.hasOwn(events, event)) }
}

let remoteKeys: { issuer: string; keys: JWTVerifyGetKey } | null = null

/** Reads the keys through the same private route as sign-in. An unknown key ID makes jose read them again, at most every 30 seconds. */
async function readProfileHubKeys(issuer: string) {
  if (remoteKeys?.issuer === issuer) return remoteKeys.keys
  installProfileHubFetchRouter(issuer, getServiceBinding('PROFILEHUB_EGRESS'))
  const response = await fetch(`${issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (!response.ok) throw new Error(`ProfileHub discovery returned ${response.status}`)
  const { jwks_uri: jwksUri } = await response.json() as { jwks_uri?: string }
  if (!jwksUri || new URL(jwksUri).origin !== new URL(issuer).origin) throw new Error('ProfileHub discovery has no usable jwks_uri')
  const keys = createRemoteJWKSet(new URL(jwksUri), { timeoutDuration: FETCH_TIMEOUT_MS })
  remoteKeys = { issuer, keys }
  return keys
}

export async function readAccountNotice(token: string): Promise<AccountNotice> {
  const issuer = getProfileHubIssuer()
  const clientId = getProfileHubOAuthConfig()?.clientId
  if (!issuer || !clientId) throw new Error('ProfileHub is not configured')
  return verifyAccountNotice(token, { issuer, clientId, keys: await readProfileHubKeys(issuer) })
}
