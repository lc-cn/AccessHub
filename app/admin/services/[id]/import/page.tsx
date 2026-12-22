import { ImportApis } from '@/components/admin/service-detail'

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <ImportApis key={id} id={id}/>
}
