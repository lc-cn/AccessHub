import { MappingDetail } from '@/components/admin/product-detail'

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <MappingDetail key={id} id={id}/>
}
