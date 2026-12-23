import { headers } from 'next/headers'
import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { startCheckout } from '@/lib/storefront'

/** A plain link opens this in a new tab, which a script could not do after waiting for an answer. */
export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user) return NextResponse.redirect(new URL('/login', request.url))
  const url = await startCheckout(new URL(request.url).searchParams.get('sku') ?? '', session.user.id)
  if (!url) return NextResponse.json({ error: '这个商品已停售，请返回重新选择' }, { status: 404 })
  return NextResponse.redirect(url, { headers: { 'cache-control': 'no-store, private', 'referrer-policy': 'no-referrer' } })
}
