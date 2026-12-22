import { redirect } from 'next/navigation'

export default function Page() {
  redirect('/admin/logs?tab=tasks')
}
