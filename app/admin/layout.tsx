import { redirect } from 'next/navigation'
import { eq } from 'drizzle-orm'
import { getSession } from '@/lib/auth'
import { AdminShell } from '@/components/admin/admin-shell'
import { db } from '@/lib/db'
import { user } from '@/lib/db/schema'

export const metadata = {
  title: 'AccessHub 管理后台',
  description: '管理 AccessHub 的用户、订单、计划、商品和服务。',
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession()
  if (!session?.user) redirect('/login?next=%2Fadmin')

  const [account] = await db.select({ role: user.role, name: user.name, image: user.image }).from(user).where(eq(user.id, session.user.id)).limit(1)
  if (account?.role !== 'admin') redirect('/dashboard')

  return <AdminShell user={{ name: account.name, image: account.image }}>{children}</AdminShell>
}
