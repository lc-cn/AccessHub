import { headers } from 'next/headers'
import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'
import { reserveApiUsage } from '@/lib/gateway-allowance'
import { assertNotSuspended, UserSuspendedError } from '@/lib/user-suspension'

export async function POST() {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  try { await assertNotSuspended(db, session.user.id) } catch (error) {
    if (!(error instanceof UserSuspendedError)) throw error
    return NextResponse.json({ error: error.code, detail: error.message }, { status: 403 })
  }
  const reservation = await reserveApiUsage(session.user.id)
  if (!reservation.ok) return NextResponse.json(reservation.body, { status: reservation.status })
  const { charge: _charge, ...result } = reservation
  return NextResponse.json(result)
}
