import { redirect } from 'next/navigation'
import { getSession } from '@/lib/account/session'
import { safeNextPath } from '@/lib/safe-next-path'
import ReauthenticateForm from './reauthenticate-form'

export default async function ReauthenticatePage({ searchParams }: { searchParams: Promise<{ next?: string | string[]; error?: string | string[] }> }) {
  const { next, error } = await searchParams
  const destination = safeNextPath(typeof next === 'string' ? next : null, '/account/security')
  if (!(await getSession())?.user) redirect(`/login?next=${encodeURIComponent(destination)}`)
  return <ReauthenticateForm next={destination} error={error ? String(error) : null}/>
}
