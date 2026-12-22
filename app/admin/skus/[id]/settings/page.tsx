import { SkuDetail } from '@/components/admin/product-detail'

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <SkuDetail key={id} id={id} tab="settings"/>
}
