import { ServiceDetail } from '@/components/admin/service-detail'

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <ServiceDetail key={id} id={id} tab="settings"/>
}
