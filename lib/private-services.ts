export type PrivateService = { binding: string; origin: URL }

const BINDING_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/
// These names already have dedicated routing and must not be redirected by configuration.
const RESERVED_BINDINGS = new Set(['QQSIGN', 'PROFILEHUB_EGRESS'])

/**
 * Parses PRIVATE_SERVICES: comma-separated NAME=origin pairs, for example
 * `BILLING=http://10.0.0.5:8080,NOTES=http://10.0.0.6:3000`.
 *
 * This is the explicit allowlist for upstreams on a private network. It is
 * controlled by the deployment, not by the admin UI, so the general upstream
 * address check never has to be relaxed. An invalid entry is an error: a typo
 * must not silently remove a service.
 */
export function parsePrivateServices(value: string | undefined): PrivateService[] {
  const services = new Map<string, PrivateService>()
  for (const entry of (value ?? '').split(',').map((item) => item.trim()).filter(Boolean)) {
    const separator = entry.indexOf('=')
    const binding = entry.slice(0, Math.max(separator, 0)).trim()
    if (!BINDING_NAME.test(binding)) throw new Error('PRIVATE_SERVICES entries must look like NAME=http://host:port')
    if (RESERVED_BINDINGS.has(binding)) throw new Error(`PRIVATE_SERVICES cannot redefine ${binding}`)
    if (services.has(binding)) throw new Error(`PRIVATE_SERVICES declares ${binding} more than once`)
    let origin: URL
    try { origin = new URL(entry.slice(separator + 1).trim()) } catch { throw new Error(`PRIVATE_SERVICES has an invalid URL for ${binding}`) }
    if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/') {
      throw new Error(`PRIVATE_SERVICES must use an HTTP(S) origin for ${binding}`)
    }
    services.set(binding, { binding, origin })
  }
  return [...services.values()]
}

export function listPrivateServices() {
  return parsePrivateServices(process.env.PRIVATE_SERVICES)
}

export function findPrivateService(binding: string) {
  return listPrivateServices().find((service) => service.binding === binding) ?? null
}
