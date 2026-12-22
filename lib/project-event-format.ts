import { createHmac } from 'node:crypto'

export const projectEventTypes = ['purchase.completed', 'purchase.revoked'] as const
export type ProjectEventType = typeof projectEventTypes[number]

export type PurchaseEventData = {
  grantId: string
  orderId: string | null
  externalOrderId: string | null
  provider: string | null
  product: string
  skuCode: string
  months: number
  amount: string | null
  currency: string | null
  buyer: { issuer: string; subject: string }
}

type StoredProjectEvent = { id: string; type: string; sequence: number; createdAt: Date; data: Record<string, unknown> }

/** The same envelope is pushed and returned by the pull API. */
export function presentProjectEvent(event: StoredProjectEvent, projectCode: string) {
  return { id: event.id, type: event.type, version: 1, sequence: event.sequence, occurredAt: event.createdAt.toISOString(), application: projectCode, data: event.data }
}

export function signProjectEvent(secret: string, eventId: string, timestamp: number, body: string) {
  return `v1=${createHmac('sha256', secret).update(`${eventId}.${timestamp}.${body}`).digest('hex')}`
}

/** Payment providers report amounts as free text. Returns two decimals, or null when it is not a plain amount. */
export function normalizeAmount(value: string | null | undefined) {
  const match = /^(\d{1,12})(?:\.(\d{1,2})0*)?$/.exec((value ?? '').trim())
  return match ? `${BigInt(match[1])}.${(match[2] ?? '').padEnd(2, '0')}` : null
}

export function parseEventCursor(value: string | null) {
  if (value === null || value === '') return 0
  const cursor = Number(value)
  return /^\d+$/.test(value) && cursor <= 2_147_483_647 ? cursor : null
}

export function parseEventLimit(value: string | null) {
  if (value === null || value === '') return 100
  const limit = Number(value)
  return Number.isSafeInteger(limit) && limit >= 1 && limit <= 100 ? limit : null
}
