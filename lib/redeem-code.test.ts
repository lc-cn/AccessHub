import assert from 'node:assert/strict'
import test from 'node:test'
import { codeFromFragment, normalizeRedeemCode, redeemLink } from './redeem-code.ts'

test('finds the code in what a customer pastes', () => {
  assert.equal(normalizeRedeemCode(' accs-12ab34-cd56ef '), 'ACCS-12AB34-CD56EF')
  assert.equal(normalizeRedeemCode('- AFD-0011AABB-CCDD2233（1 个月有效）'), 'AFD-0011AABB-CCDD2233')
  assert.equal(normalizeRedeemCode('AFD—0011AABB—CCDD2233'), 'AFD-0011AABB-CCDD2233')
  assert.equal(normalizeRedeemCode('https://hub.example/redeem-codes#code=ACCS-12AB34-CD56EF'), 'ACCS-12AB34-CD56EF')
})

test('keeps codes in any other format', () => {
  assert.equal(normalizeRedeemCode('spring-gift'), 'SPRING-GIFT')
  assert.equal(normalizeRedeemCode(undefined), '')
})

test('a link carries the code in its fragment', () => {
  const link = redeemLink('https://hub.example/', 'ACCS-12AB34-CD56EF')
  assert.equal(link, 'https://hub.example/redeem-codes#code=ACCS-12AB34-CD56EF')
  assert.equal(codeFromFragment(new URL(link).hash), 'ACCS-12AB34-CD56EF')
  assert.equal(codeFromFragment('#top'), '')
  assert.equal(codeFromFragment(''), '')
})
