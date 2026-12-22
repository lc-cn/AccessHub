import { ApiEditor } from '@/components/admin/api-editor'

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ApiEditor serviceId={(await params).id}/>
}
