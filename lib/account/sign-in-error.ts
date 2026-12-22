import { ACCOUNT_DISABLED_CODE, ACCOUNT_DISABLED_MESSAGE } from './disabled-message.ts'

/** ProfileHub refuses every request like this one until somebody changes a setting. */
const CONFIGURATION_ERRORS = new Set(['invalid_scope', 'unauthorized_client', 'invalid_request', 'oauth_provider_not_found', 'issuer_mismatch'])
const EXPIRED_ERRORS = new Set(['state_mismatch', 'state_not_found', 'invalid_code'])

/**
 * Explains why a round trip to ProfileHub failed. The code comes from the
 * address, which anyone can write, so only a plain code is ever repeated.
 */
export function signInErrorText(code: string | null, action: '登录' | '验证'): string {
  if (!code) return ''
  if (code === ACCOUNT_DISABLED_CODE) return ACCOUNT_DISABLED_MESSAGE
  if (code === 'access_denied') return `${action}没有完成：你取消了授权，或者这个 ProfileHub 账号不能登录 AccessHub。`
  if (code === 'invalid_scope') return `${action}没有完成：ProfileHub 没有允许 AccessHub 读取它需要的信息，重试没有用。请管理员在 ProfileHub 的 AccessHub 接入设置里检查“允许读取的信息”（invalid_scope）。`
  if (CONFIGURATION_ERRORS.has(code)) return `${action}没有完成：AccessHub 与 ProfileHub 的对接设置有误，重试没有用，请联系管理员（${code}）。`
  if (EXPIRED_ERRORS.has(code)) return `${action}没有完成：这次${action}已过期或已经用过，请重新开始。`
  return `${action}没有完成，请重试${/^\w{1,60}$/.test(code) ? `；仍然不行时，请把错误代码告诉管理员（${code}）` : ''}。`
}
