import assert from 'node:assert/strict'
import test from 'node:test'
import { suggestSkuCode } from './sku-code.ts'

test('suggests a valid product code', () => {
  assert.equal(suggestSkuCode('my_shop', 'pro:monthly', '3'), 'MY-SHOP-PRO-MONTHLY-3M')
  assert.match(suggestSkuCode('a'.repeat(64), 'b'.repeat(128), '12'), /^[A-Z0-9][A-Z0-9._-]{1,63}$/)
})

test('suggests nothing while the product or its months are missing', () => {
  assert.equal(suggestSkuCode('shop', ' ', '1'), '')
  assert.equal(suggestSkuCode('shop', 'basic', ''), '')
  assert.equal(suggestSkuCode('shop', 'basic', '-1'), '')
})
