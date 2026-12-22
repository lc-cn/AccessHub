import assert from 'node:assert/strict'
import { test } from 'node:test'
import { signInErrorText } from './sign-in-error.ts'

test('a refused scope is reported as a setting to change, not as something to retry', () => {
  const text = signInErrorText('invalid_scope', '验证')
  assert.match(text, /允许读取的信息/)
  assert.doesNotMatch(text, /请重试/)
})

test('an unknown code is shown, but no other text from the address', () => {
  assert.match(signInErrorText('unable_to_link_account', '登录'), /unable_to_link_account/)
  assert.equal(signInErrorText('请拨打 123 找回账号', '登录'), '登录没有完成，请重试。')
  assert.equal(signInErrorText(null, '登录'), '')
})
