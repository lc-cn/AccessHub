import { NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { reserveApiUsage } from '@/lib/gateway-allowance'

export async function POST() {
  const session = await getSession()
  if (!session?.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const reservation = await reserveApiUsage(session.user.id)
  if (!reservation.ok) return NextResponse.json(reservation.body, { status: reservation.status })
  const { charge: _charge, ...result } = reservation
  return NextResponse.json(result)
}
