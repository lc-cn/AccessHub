import { headers } from 'next/headers'
import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { readCheckoutState } from '@/lib/storefront'

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user) return NextResponse.json({ error: '请先登录' }, { status: 401 })
  const query = new URL(request.url).searchParams
  const since = new Date(query.get('since') ?? '')
  if (Number.isNaN(since.getTime())) return NextResponse.json({ error: 'invalid_request' }, { status: 400 })
  const state = await readCheckoutState({ skuId: query.get('sku') ?? '', userId: session.user.id, since })
  return NextResponse.json({ state }, { headers: { 'cache-control': 'no-store, private' } })
}
