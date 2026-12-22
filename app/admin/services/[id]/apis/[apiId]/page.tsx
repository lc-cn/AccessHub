import { ApiEditor } from '@/components/admin/api-editor'

export default async function Page({ params }: { params: Promise<{ id: string; apiId: string }> }) {
  const { id, apiId } = await params
  return <ApiEditor key={apiId} serviceId={id} apiId={apiId}/>
}
