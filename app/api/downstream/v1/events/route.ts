import { NextResponse } from 'next/server'
import { parseEventCursor, parseEventLimit, presentProjectEvent } from '@/lib/project-event-format'
import { readProjectEvents } from '@/lib/project-events'
import { authenticateProject } from '@/lib/projects'

const headers = { 'cache-control': 'no-store, private' }

export async function GET(request: Request) {
  const project = await authenticateProject(request)
  if (!project) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: { ...headers, 'www-authenticate': 'Bearer' } })
  const query = new URL(request.url).searchParams
  const after = parseEventCursor(query.get('after'))
  const limit = parseEventLimit(query.get('limit'))
  if (after === null || limit === null) return NextResponse.json({ error: 'invalid_request', detail: 'after must be a sequence number and limit must be 1-100' }, { status: 400, headers })
  const { rows, nextCursor, hasMore } = await readProjectEvents(project.id, after, limit)
  return NextResponse.json({ events: rows.map((row) => presentProjectEvent(row, project.code)), nextCursor, hasMore }, { headers })
}
