import { getSession } from '@/lib/auth.ts'
import { AccountError } from './errors.ts'

export { getSession }

export async function requireSession() {
  const session = await getSession()
  if (!session?.user) {
    throw new AccountError('unauthorized', '请先登录。', 401)
  }
  return session
}
