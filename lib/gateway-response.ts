const FORWARDED_HEADERS = ['content-type', 'content-language', 'content-disposition', 'etag', 'last-modified', 'retry-after']

/**
 * Upstream content is served from the AccessHub origin, so it must never run
 * there as a page, and a response to an authenticated call must never be kept
 * by a shared cache.
 */
export function gatewayResponseHeaders(upstream: Headers, requestId: string) {
  const headers = new Headers()
  for (const name of FORWARDED_HEADERS) {
    const value = upstream.get(name)
    if (value) headers.set(name, value)
  }
  headers.set('cache-control', privateCacheControl(upstream.get('cache-control')))
  headers.set('x-content-type-options', 'nosniff')
  headers.set('content-security-policy', "sandbox; default-src 'none'; frame-ancestors 'none'")
  headers.set('x-request-id', requestId)
  return headers
}

export function privateCacheControl(value: string | null) {
  const directives = (value ?? '').split(',').map((item) => item.trim()).filter((item) => item && !/^(?:public|private|s-maxage)\b/i.test(item))
  return directives.length ? ['private', ...directives].join(', ') : 'private, no-store'
}
