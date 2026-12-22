import { NextResponse } from 'next/server'
import { applyAccountNotice } from '@/lib/account/disabled'
import { InvalidNoticeError, readAccountNotice } from '@/lib/profilehub-notice'

const headers = { 'cache-control': 'no-store' }
const MAX_BODY_LENGTH = 16_384

/** ProfileHub calls this when an account is signed out, disabled or deleted. The signed token is the only credential. */
export async function POST(request: Request) {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_LENGTH) return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers })
  const body = await request.text()
  const token = body.length <= MAX_BODY_LENGTH ? new URLSearchParams(body).get('logout_token') : null
  if (!token) return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers })
  try {
    await applyAccountNotice(await readAccountNotice(token))
    return new NextResponse(null, { status: 204, headers })
  } catch (error) {
    if (error instanceof InvalidNoticeError) {
      console.warn('[account-notice] rejected', error.message)
      return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers })
    }
    console.error('[account-notice] not applied', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'temporarily_unavailable' }, { status: 503, headers })
  }
}
