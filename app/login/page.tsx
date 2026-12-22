import { getProfileHubOAuthConfig } from '@/lib/profilehub-oauth'
import LoginForm from './login-form'

// Sign-in options come from runtime configuration. A build-time render would
// freeze them, and builds do not have the ProfileHub settings.
export const dynamic = 'force-dynamic'

export default function LoginPage() {
  return <LoginForm profileHubEnabled={getProfileHubOAuthConfig() !== null} />
}
