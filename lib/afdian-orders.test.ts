import assert from 'node:assert/strict'
import test from 'node:test'
import { signAfdianOpenApi } from './afdian-commerce.ts'
import { queryAfdianOrder, readAfdianOrderResponse } from './afdian-orders.ts'

const order = { out_trade_no: '100', status: 2, user_id: 'buyer', plan_id: 'plan', month: 1, total_amount: '5.00' }
const response = (...list: unknown[]) => ({ ec: 200, em: 'ok', data: { list } })

test('only a paid order with exactly the requested number is accepted', () => {
  assert.equal(readAfdianOrderResponse(response({ ...order, out_trade_no: '1001' }, order), '100').outcome, 'paid')
  const rejected: unknown[] = [
    null, {}, { ec: 400005, em: 'sign validation failed' }, { ec: 200 }, response(), response(null),
    response({ ...order, out_trade_no: '1001' }), response({ ...order, status: 1 }), response({ ...order, user_id: '' }), response({ ...order, month: 0 }),
  ]
  for (const payload of rejected) assert.equal(readAfdianOrderResponse(payload, '100').outcome, 'unverified', JSON.stringify(payload))
})

test('the order query is signed, and every failure leaves the order unverified', async (context) => {
  const previous = { user: process.env.AFDIAN_USER_ID, token: process.env.AFDIAN_ADMIN_TOKEN }
  context.after(() => {
    for (const [name, value] of [['AFDIAN_USER_ID', previous.user], ['AFDIAN_ADMIN_TOKEN', previous.token]] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
  delete process.env.AFDIAN_USER_ID
  delete process.env.AFDIAN_ADMIN_TOKEN
  const unused = (async () => { throw new Error('must not be called') }) as typeof fetch
  assert.match(JSON.stringify(await queryAfdianOrder('100', unused)), /凭据尚未配置/)

  process.env.AFDIAN_USER_ID = 'creator'
  process.env.AFDIAN_ADMIN_TOKEN = 'secret'
  let sent: { url: string; body: { user_id: string; params: string; ts: number; sign: string } } | undefined
  const accept = (async (url: string, init: RequestInit) => { sent = { url, body: JSON.parse(String(init.body)) }; return Response.json(response(order)) }) as typeof fetch
  assert.equal((await queryAfdianOrder('100', accept)).outcome, 'paid')
  assert.equal(sent?.url, 'https://afdian.com/api/open/query-order')
  assert.deepEqual(JSON.parse(sent!.body.params), { out_trade_no: '100' })
  assert.equal(sent!.body.sign, signAfdianOpenApi('secret', 'creator', sent!.body.params, sent!.body.ts))
  assert.ok(!JSON.stringify(sent).includes('secret'))

  const failures = [async () => new Response('', { status: 502 }), async () => new Response('<html>'), async () => { throw new Error('offline') }] as unknown as Array<typeof fetch>
  for (const send of failures) assert.equal((await queryAfdianOrder('100', send)).outcome, 'unverified')
})
