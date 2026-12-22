/** How long a sign-in at ProfileHub counts as recent. */
export function getFreshSessionMaxAgeSeconds(): number {
  const rawValue = process.env.FRESH_SESSION_MAX_AGE_MINUTES?.trim() || '15'
  const minutes = Number(rawValue)
  if (!Number.isInteger(minutes) || minutes <= 0) {
    throw new Error('FRESH_SESSION_MAX_AGE_MINUTES 必须是大于 0 的整数。')
  }
  return minutes * 60
}
