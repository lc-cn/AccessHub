import { redirect } from 'next/navigation'
import { getSession } from '@/lib/account/session'
import { getAccountSecurity } from '@/lib/account/read-models'
import ReauthenticateForm from './reauthenticate-form'

export default async function ReauthenticatePage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const current = await getSession()
  if (!current?.user) {
    const { next } = await searchParams
    redirect(`/login?next=${encodeURIComponent(typeof next === 'string' ? next : '/account/security')}`)
  }
  const { passkeys } = await getAccountSecurity(current.user.id, current.session.id)
  return <ReauthenticateForm email={current.user.email} hasPasskey={passkeys.length > 0}/>
}
