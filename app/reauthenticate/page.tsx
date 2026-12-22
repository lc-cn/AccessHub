import { and, eq } from 'drizzle-orm'
import { redirect } from 'next/navigation'
import { getFreshSessionMaxAgeSeconds } from '@/lib/account/fresh-session'
import { getSession } from '@/lib/account/session'
import { db } from '@/lib/db'
import { account } from '@/lib/db/schema'
import { PROFILEHUB_PROVIDER_ID } from '@/lib/profilehub-oauth'
import { safeNextPath } from '@/lib/safe-next-path'
import ReauthenticateForm from './reauthenticate-form'

export default async function ReauthenticatePage({ searchParams }: { searchParams: Promise<{ next?: string | string[]; error?: string | string[] }> }) {
  const { next, error } = await searchParams
  const destination = safeNextPath(typeof next === 'string' ? next : null, '/account/security')
  const session = await getSession()
  if (!session?.user) redirect(`/login?next=${encodeURIComponent(destination)}`)
  const [linked] = await db.select({ subject: account.accountId }).from(account)
    .where(and(eq(account.userId, session.user.id), eq(account.providerId, PROFILEHUB_PROVIDER_ID))).limit(1)
  return <ReauthenticateForm next={destination} error={error ? String(error) : null} accountName={session.user.email} request={{
    // Below the limit checked here, so that a sign-in ProfileHub accepts is still recent after the consent page.
    max_age: String(Math.floor(getFreshSessionMaxAgeSeconds() * 2 / 3)),
    // Lets ProfileHub offer the right account first. The callback still checks the subject.
    ...(linked ? { login_hint: linked.subject } : {}),
  }}/>
}
