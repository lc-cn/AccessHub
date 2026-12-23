import { redirect } from 'next/navigation'
import { BuyPage, ProductMissing } from '@/components/access-hub/buy-page'
import { getSession } from '@/lib/account/session'
import { db } from '@/lib/db'
import { findProjectBuyer } from '@/lib/project-events'
import { readStorefront, storefrontPath } from '@/lib/storefront'

export const dynamic = 'force-dynamic'
export const metadata = { title: '购买 · AccessHub' }

const decode = (value: string) => { try { return decodeURIComponent(value) } catch { return value } }

export default async function Page({ params }: { params: Promise<{ project: string; product: string }> }) {
  const input = await params
  const [project, product] = [decode(input.project), decode(input.product)]
  const session = await getSession()
  if (!session?.user) redirect(`/login?next=${encodeURIComponent(storefrontPath(project, product))}`)
  const store = await readStorefront(project, product)
  if (!store) return <ProductMissing/>
  const linked = await db.transaction((tx) => findProjectBuyer(tx, session.user.id))
  return <BuyPage projectName={store.project.name} siteUrl={store.project.siteUrl} items={store.items} account={{ name: session.user.name, email: session.user.email }} linked={linked !== null} path={storefrontPath(project, product)} since={new Date().toISOString()}/>
}
