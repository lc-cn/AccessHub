import { NextResponse } from 'next/server'
import { readProjectEntitlements } from '@/lib/project-entitlements'
import { authenticateProject } from '@/lib/projects'

const headers = { 'cache-control': 'no-store, private' }

export async function GET(request: Request) {
  const project = await authenticateProject(request)
  if (!project) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: { ...headers, 'www-authenticate': 'Bearer' } })
  const subject = new URL(request.url).searchParams.get('subject')?.trim()
  if (!subject || subject.length > 255) return NextResponse.json({ error: 'invalid_request', detail: 'subject must be a ProfileHub subject' }, { status: 400, headers })
  const entitlements = await readProjectEntitlements(project.id, subject)
  if (!entitlements) return NextResponse.json({ error: 'service_misconfigured' }, { status: 503, headers })
  return NextResponse.json({ application: project.code, ...entitlements }, { headers })
}
