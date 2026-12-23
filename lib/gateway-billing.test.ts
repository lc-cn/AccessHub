import assert from 'node:assert/strict'
import test from 'node:test'
import { chargedUsageUnits } from './gateway-billing.ts'

test('charges only for an exact HTTP 200 response under the 200 rule', () => {
  assert.equal(chargedUsageUnits(200, 3, '200'), 3)
  for (const status of [201, 202, 204, 299, 304, 400, 500]) assert.equal(chargedUsageUnits(status, 3, '200'), 0)
})

test('charges for every successful response under the 2xx rule', () => {
  for (const status of [200, 201, 202, 204, 299]) assert.equal(chargedUsageUnits(status, 3, '2xx'), 3)
  for (const status of [199, 300, 304, 400, 429, 500, 502]) assert.equal(chargedUsageUnits(status, 3, '2xx'), 0)
})

test('keeps free APIs free after a successful response', () => {
  assert.equal(chargedUsageUnits(200, 0, '200'), 0)
  assert.equal(chargedUsageUnits(201, 0, '2xx'), 0)
})
