/** Matches the codes AccessHub issues, inside whatever the customer pasted with them. */
const issuedCode = /(?:AFD|ACCS)-[0-9A-F]{4,}-[0-9A-F]{4,}/

export function normalizeRedeemCode(input: unknown) {
  const text = String(input ?? '').trim().toUpperCase().replace(/[‐-―−－]/g, '-')
  return text.match(issuedCode)?.[0] ?? text
}

/** The code is in the fragment, which browsers do not send, so it stays out of request logs. */
export const redeemLink = (origin: string, code: string) => `${origin.replace(/\/$/, '')}/redeem-codes#code=${encodeURIComponent(code)}`

export function codeFromFragment(fragment: string) {
  return normalizeRedeemCode(new URLSearchParams(fragment.replace(/^#/, '')).get('code')).slice(0, 128)
}
