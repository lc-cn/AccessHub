import { afdianOpenApiRequest } from './afdian-commerce.ts'
import { parseAfdianOrder, type PaidAfdianOrder } from './afdian-webhook.ts'

export type AfdianOrderLookup = { outcome: 'paid'; paid: PaidAfdianOrder } | { outcome: 'unverified'; error: string }

/** Picks the paid order with exactly this number out of a query-order response. */
export function readAfdianOrderResponse(payload: unknown, outTradeNo: string): AfdianOrderLookup {
  const body = payload as { ec?: unknown; em?: unknown; data?: { list?: unknown } } | null
  if (body?.ec !== 200) return { outcome: 'unverified', error: `爱发电订单查询失败：${String(body?.em || '响应无效').slice(0, 200)}` }
  const list = Array.isArray(body.data?.list) ? body.data.list as Array<Record<string, unknown> | null> : []
  const order = list.find((item) => String(item?.out_trade_no ?? '') === outTradeNo)
  if (!order) return { outcome: 'unverified', error: '爱发电中查不到这笔订单' }
  const parsed = parseAfdianOrder(order)
  if (parsed.outcome !== 'paid') return { outcome: 'unverified', error: `爱发电中的订单不可发放：${parsed.outcome === 'probe' ? 'probe' : parsed.message}` }
  return { outcome: 'paid', paid: parsed }
}

/** Reads an order from Afdian itself; a callback alone never proves a payment. */
export async function queryAfdianOrder(outTradeNo: string, send: typeof fetch = fetch): Promise<AfdianOrderLookup> {
  const userId = process.env.AFDIAN_USER_ID
  const token = process.env.AFDIAN_ADMIN_TOKEN
  if (!userId || !token) return { outcome: 'unverified', error: '爱发电 OpenAPI 凭据尚未配置，无法核实订单' }
  try {
    const response = await send('https://afdian.com/api/open/query-order', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(afdianOpenApiRequest({ token, userId, params: { out_trade_no: outTradeNo } })),
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    })
    if (!response.ok) return { outcome: 'unverified', error: `爱发电订单查询失败（HTTP ${response.status}）` }
    return readAfdianOrderResponse(await response.json().catch(() => null), outTradeNo)
  } catch (error) {
    return { outcome: 'unverified', error: `爱发电订单查询失败：${error instanceof Error ? error.message : '网络错误'}` }
  }
}
