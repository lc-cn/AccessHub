import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createProfileHubFetchRouter, getProfileHubOAuthConfig, getProfileHubSecurityUrl, getProfileHubSignOutUrl, PROFILEHUB_PROVIDER_ID } from './profilehub-oauth.ts'

const env = {
  PROFILEHUB_ISSUER_URL: 'https://profile.l2cl.link/',
  PROFILEHUB_CLIENT_ID: 'accesshub',
  PROFILEHUB_CLIENT_SECRET: 'test-secret',
  BETTER_AUTH_URL: 'https://l2cl.link',
}

test('ProfileHub uses its canonical provider identity and protocol guarantees', () => {
  const config = getProfileHubOAuthConfig(env)!
  assert.equal(config.name, 'ProfileHub')
  assert.equal(config.providerId, 'profilehub')
  assert.equal(PROFILEHUB_PROVIDER_ID, 'profilehub')
  assert.equal(config.discoveryUrl, 'https://profile.l2cl.link/.well-known/openid-configuration')
  assert.equal(config.requireIdTokenVerification, true)
  assert.equal(config.pkce, true)
  assert.equal(config.postLogoutRedirectURI, 'https://l2cl.link/login')
})

test('empty or partial configuration fails explicitly', () => {
  assert.equal(getProfileHubOAuthConfig({}), null)
  assert.throws(() => getProfileHubOAuthConfig({ PROFILEHUB_CLIENT_ID: 'accesshub' }), /PROFILEHUB_ISSUER_URL/)
  assert.throws(() => getProfileHubOAuthConfig({ ...env, PROFILEHUB_CLIENT_SECRET: '' }))
})

test('passkey management points at the ProfileHub security page', () => {
  assert.equal(getProfileHubSecurityUrl(env), 'https://profile.l2cl.link/profile?tab=security')
  assert.equal(getProfileHubSecurityUrl({}), null)
})

test('signing out of ProfileHub returns to the registered login page', () => {
  assert.equal(getProfileHubSignOutUrl(env), 'https://profile.l2cl.link/oauth/logout?client_id=accesshub&post_logout_redirect_uri=https%3A%2F%2Fl2cl.link%2Flogin')
  assert.equal(getProfileHubSignOutUrl({ ...env, BETTER_AUTH_URL: undefined }), null)
  assert.equal(getProfileHubSignOutUrl({}), null)
})

test('ProfileHub fetch router only sends issuer requests through the service binding', async () => {
  const bound: string[] = []
  const fallback: string[] = []
  const routedFetch = createProfileHubFetchRouter(
    'https://profile.l2cl.link/.well-known/openid-configuration',
    { fetch: async (request) => {
      bound.push(request.url)
      return new Response('bound')
    } },
    (async (input) => {
      fallback.push(String(input))
      return new Response('fallback')
    }) as typeof fetch,
  )

  assert.equal(await (await routedFetch('https://profile.l2cl.link/oauth/token')).text(), 'bound')
  assert.equal(await (await routedFetch('https://example.com/data')).text(), 'fallback')
  assert.deepEqual(bound, ['https://profile.l2cl.link/oauth/token'])
  assert.deepEqual(fallback, ['https://example.com/data'])
})

test('asks for roles only when a ProfileHub role decides who is an administrator', () => {
  const env = { PROFILEHUB_ISSUER_URL: 'https://profile.example', PROFILEHUB_CLIENT_ID: 'id', PROFILEHUB_CLIENT_SECRET: 'secret' }
  assert.equal(getProfileHubOAuthConfig(env)?.scopes?.includes('permissions'), false)
  assert.equal(getProfileHubOAuthConfig({ ...env, PROFILEHUB_ADMIN_ROLE: ' ' })?.scopes?.includes('permissions'), false)
  assert.equal(getProfileHubOAuthConfig({ ...env, PROFILEHUB_ADMIN_ROLE: 'admin' })?.scopes?.includes('permissions'), true)
})
