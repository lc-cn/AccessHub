import { redirect } from 'next/navigation'
import { eq } from 'drizzle-orm'
import { readAdminState } from '@/lib/admin-role'
import { getSession } from '@/lib/auth'
import { AdminAccessNotice } from '@/components/admin/access-notice'
import { AdminShell } from '@/components/admin/admin-shell'
import { db } from '@/lib/db'
import { user } from '@/lib/db/schema'
import { getProfileHubAdminRole } from '@/lib/profilehub-oauth'

export const metadata = {
  title: 'AccessHub 管理后台',
  description: '管理 AccessHub 的用户、订单、计划、商品和服务。',
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession()
  if (!session?.user) redirect('/login?next=%2Fadmin')

  const state = await readAdminState(db, session.user.id)
  if (state !== 'admin') {
    if (!getProfileHubAdminRole()) redirect('/dashboard')
    return <AdminAccessNotice state={state}/>
  }
  const [account] = await db.select({ name: user.name, image: user.image }).from(user).where(eq(user.id, session.user.id)).limit(1)

  return <AdminShell user={{ name: account.name, image: account.image }}>{children}</AdminShell>
}
