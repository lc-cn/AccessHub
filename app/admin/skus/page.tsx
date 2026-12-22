import { ProductsPage } from '@/components/admin/products'

const views = { codes: 'codes', mappings: 'mappings' } as const

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams
  return <ProductsPage view={typeof tab === 'string' && Object.hasOwn(views, tab) ? views[tab as keyof typeof views] : 'skus'}/>
}
