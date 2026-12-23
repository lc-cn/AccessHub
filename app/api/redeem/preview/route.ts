import { headers } from 'next/headers'
import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'
import { normalizeRedeemCode } from '@/lib/redeem-code'
import { limitRedeemMisses } from '@/lib/redeem-attempts'
import { previewRedeemCode } from '@/lib/redeem-preview'
import { assertNotSuspended, UserSuspendedError } from '@/lib/user-suspension'

const noStore = { 'cache-control': 'no-store, private' }

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user) return NextResponse.json({ error: '请先登录' }, { status: 401, headers: noStore })
  const body = await request.json().catch(() => null) as { code?: unknown } | null
  const code = normalizeRedeemCode(body?.code)
  if (!code) return NextResponse.json({ error: '请输入兑换码' }, { status: 400, headers: noStore })
  try {
    await assertNotSuspended(db, session.user.id)
  } catch (error) {
    if (error instanceof UserSuspendedError) return NextResponse.json({ error: error.message, code: error.code }, { status: 403, headers: noStore })
    throw error
  }
  const attempt = await limitRedeemMisses(session.user.id)
  if (!attempt.ok) return attempt.response
  const result = await previewRedeemCode(db, { code, userId: session.user.id }).catch(async (error: unknown) => { await attempt.release(); throw error })
  if (result.ok || result.code !== 'code_not_found') await attempt.release()
  return result.ok ? NextResponse.json(result.value, { headers: noStore }) : NextResponse.json({ error: result.error, code: result.code }, { status: result.status, headers: noStore })
}
