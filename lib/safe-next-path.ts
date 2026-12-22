/** Returns `next` only when a browser would resolve it to a page of this site. */
export function safeNextPath(next: string | null | undefined, fallback: string): string {
  if (!next?.startsWith('/')) return fallback
  // Any origin works as the base: a path keeps it, `//host` and `/\host` replace it.
  const base = 'https://site.invalid'
  try {
    const url = new URL(next, base)
    if (url.origin !== base) return fallback
    const path = `${url.pathname}${url.search}${url.hash}`
    return path.startsWith('//') ? fallback : path
  } catch {
    return fallback
  }
}
