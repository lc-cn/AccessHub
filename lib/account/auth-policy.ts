export const AUTH_RATE_LIMITS = {
  '/sign-in/social': { window: 60, max: 20 },
  '/link-social': { window: 60, max: 20 },
} as const

export const AUTH_IP_ADDRESS_HEADERS = ['cf-connecting-ip'] as const

export const AUTH_RATE_LIMIT = { enabled: true, window: 60, max: 100, customRules: AUTH_RATE_LIMITS }
