import { OrdersPage } from '@/components/admin/orders'

const views = { payments: 'payments', events: 'events' } as const

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams
  return <OrdersPage view={typeof tab === 'string' && Object.hasOwn(views, tab) ? views[tab as keyof typeof views] : 'orders'}/>
}
