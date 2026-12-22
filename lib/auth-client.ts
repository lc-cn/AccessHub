import { createAuthClient } from 'better-auth/react'

export const authClient = createAuthClient({
  baseURL: typeof window !== 'undefined' ? window.location.origin : undefined,
})

/**
 * Ends the AccessHub session only, like signing out of a site that uses GitHub
 * to sign in. The login page then offers to sign out of ProfileHub as well.
 */
export async function signOutDestination(): Promise<string> {
  const result = await authClient.signOut({ disableRedirect: true })
  if (result.error) throw new Error(result.error.message || '退出登录失败')
  return '/login?signed_out=1'
}
