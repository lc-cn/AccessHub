import { getProfileHubOAuthConfig } from '@/lib/profilehub-oauth'
import LoginForm from './login-form'

// Sign-in options come from runtime configuration. A build-time render would
// freeze them, and builds do not have the ProfileHub settings.
export const dynamic = 'force-dynamic'

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  const { error } = await searchParams
  return <LoginForm profileHubEnabled={getProfileHubOAuthConfig() !== null} signInError={error ? String(error) : null} />
}
