import { PlansPage } from '@/components/admin/plans'

const views = { benefits: 'benefits', subscriptions: 'subscriptions' } as const

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams
  return <PlansPage view={typeof tab === 'string' && Object.hasOwn(views, tab) ? views[tab as keyof typeof views] : 'plans'}/>
}
