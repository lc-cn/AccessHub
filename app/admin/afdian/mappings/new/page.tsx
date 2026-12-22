import { redirect } from 'next/navigation'

export default function Page() {
  redirect('/admin/skus?tab=mappings')
}
