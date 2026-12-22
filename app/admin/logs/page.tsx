import { RecordsPage } from '@/components/admin/records'

const views = { tasks: 'tasks' } as const

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams
  return <RecordsPage view={typeof tab === 'string' && Object.hasOwn(views, tab) ? views[tab as keyof typeof views] : 'logs'}/>
}
