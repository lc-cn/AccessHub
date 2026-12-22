const key = 'accesshub:pending-redeem-code'

/** Carries a code through signing in or a page change, within this tab. */
export const keepRedeemCode = (code: string) => { if (code) sessionStorage.setItem(key, code) }

export function takeRedeemCode() {
  const code = sessionStorage.getItem(key) ?? ''
  sessionStorage.removeItem(key)
  return code
}
