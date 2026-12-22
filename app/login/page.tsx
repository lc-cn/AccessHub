import { getProfileHubOAuthConfig, getProfileHubSignOutUrl } from '@/lib/profilehub-oauth'
import LoginForm from './login-form'

// Sign-in options come from runtime configuration. A build-time render would
// freeze them, and builds do not have the ProfileHub settings.
export const dynamic = 'force-dynamic'

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string | string[]; signed_out?: string | string[]; next?: string | string[] }> }) {
  const { error, signed_out: signedOut, next } = await searchParams
  return <LoginForm profileHubEnabled={getProfileHubOAuthConfig() !== null} signInError={error ? String(error) : null} signedOut={signedOut === '1'} redeeming={typeof next === 'string' && next.split(/[?#]/)[0] === '/redeem-codes'} profileHubSignOutUrl={getProfileHubSignOutUrl()} />
}
