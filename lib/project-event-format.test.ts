import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import { normalizeAmount, parseEventCursor, parseEventLimit, presentProjectEvent, signProjectEvent } from './project-event-format.ts'

test('the signature covers the event id, the timestamp and the exact body', () => {
  const expected = createHmac('sha256', 'secret').update('event-1.1700000000.{"a":1}').digest('hex')
  assert.equal(signProjectEvent('secret', 'event-1', 1_700_000_000, '{"a":1}'), `v1=${expected}`)
})

test('amounts are two-decimal strings or null', () => {
  const cases: Array<[string | null, string | null]> = [['30', '30.00'], ['30.5', '30.50'], ['030.00', '30.00'], ['9.900', '9.90'], ['0', '0.00'], ['', null], [null, null], ['-1', null], ['1.234', null], ['1e3', null], ['￥30', null]]
  for (const [value, expected] of cases) assert.equal(normalizeAmount(value), expected, String(value))
})

test('cursor and limit reject anything ambiguous', () => {
  assert.deepEqual([null, '', '0', '12'].map(parseEventCursor), [0, 0, 0, 12])
  assert.deepEqual(['-1', '1.5', 'x', ' 1', '99999999999'].map(parseEventCursor), [null, null, null, null, null])
  assert.deepEqual([null, '1', '100', '0', '101', 'x'].map(parseEventLimit), [100, 1, 100, null, null, null])
})

test('pushed and pulled events share one versioned envelope', () => {
  assert.deepEqual(presentProjectEvent({ id: 'e', type: 'purchase.completed', sequence: 3, createdAt: new Date(0), data: { grantId: 'g' } }, 'shop'), {
    id: 'e', type: 'purchase.completed', version: 1, sequence: 3, occurredAt: '1970-01-01T00:00:00.000Z', application: 'shop', data: { grantId: 'g' },
  })
})
