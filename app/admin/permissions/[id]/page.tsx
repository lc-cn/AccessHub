import { BenefitDetail } from '@/components/admin/benefit-detail'

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <BenefitDetail key={id} id={id}/>
}
