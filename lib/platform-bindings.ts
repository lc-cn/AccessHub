import { findPrivateService } from './private-services.ts'

export type ServiceBinding = { fetch(request: Request): Promise<Response> }
export type CommerceQueue = {
  send(message: unknown, options?: { contentType?: 'json'; delaySeconds?: number }): Promise<void>
}
export type CacheNamespace = {
  get(key: string, options?: { type?: 'text'; cacheTtl?: number }): Promise<string | null>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
  delete(key: string): Promise<void>
}

// Bindings carried by the Cloudflare edge bridge. Private services on the Node
// deployment are declared with PRIVATE_SERVICES and need no entry here.
const BINDINGS = new Set(['QQSIGN', 'PROFILEHUB_EGRESS'])
const MAX_BINDING_BODY_BYTES = 64 * 1024

function bridgeConfig() {
  const rawUrl = process.env.EDGE_BRIDGE_URL
  const secret = process.env.EDGE_BRIDGE_SECRET
  if (!rawUrl || !secret) return null
  const url = new URL(rawUrl)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('EDGE_BRIDGE_URL must be an HTTPS origin')
  }
  return { url, secret }
}

async function bridgePost(path: string, payload: unknown, signal?: AbortSignal): Promise<Response> {
  const config = bridgeConfig()
  if (!config) throw new Error('Cloudflare edge bridge is not configured')
  const response = await fetch(new URL(path, config.url), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-accesshub-edge-secret': config.secret,
    },
    body: JSON.stringify(payload),
    redirect: 'manual',
    signal,
  })
  if (response.headers.get('x-accesshub-bridge-error') === '1') {
    throw new Error(`Cloudflare edge bridge failed with HTTP ${response.status}`)
  }
  return response
}

export function getServiceBinding(name: string): ServiceBinding | null {
  if (name === 'QQSIGN' && process.env.QQSIGN_PRIVATE_URL) {
    const origin = new URL(process.env.QQSIGN_PRIVATE_URL)
    if (origin.protocol !== 'http:' || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/') {
      throw new Error('QQSIGN_PRIVATE_URL must be an HTTP origin')
    }
    return {
      async fetch(request) {
        const source = new URL(request.url)
        if (source.protocol !== 'https:' || !['ts.internal', 'qsign.internal'].includes(source.hostname)) {
          throw new Error('Invalid QQSIGN binding request origin')
        }
        const body = request.method === 'GET' || request.method === 'HEAD' ? null : Buffer.from(await request.arrayBuffer())
        if (body && body.length > MAX_BINDING_BODY_BYTES) throw new Error('Worker Binding request body is too large')
        const target = new URL(source.pathname + source.search, origin)
        return fetch(target, {
          method: request.method,
          headers: request.headers,
          body,
          redirect: 'manual',
          signal: request.signal,
        })
      },
    }
  }
  const privateService = findPrivateService(name)
  if (privateService) {
    return {
      async fetch(request) {
        const source = new URL(request.url)
        if (source.protocol !== 'https:' || !source.hostname.endsWith('.internal')) throw new Error(`Invalid ${name} request origin`)
        return fetch(new URL(source.pathname + source.search, privateService.origin), {
          method: request.method,
          headers: request.headers,
          body: request.method === 'GET' || request.method === 'HEAD' ? null : await request.arrayBuffer(),
          redirect: 'manual',
          signal: request.signal,
        })
      },
    }
  }
  if (!BINDINGS.has(name) || !bridgeConfig()) return null
  return {
    async fetch(request) {
      const body = request.method === 'GET' || request.method === 'HEAD' ? null : Buffer.from(await request.arrayBuffer())
      if (body && body.length > MAX_BINDING_BODY_BYTES) throw new Error('Worker Binding request body is too large')
      return bridgePost(`/binding/${name}`, {
        url: request.url,
        method: request.method,
        headers: [...request.headers.entries()],
        body: body?.toString('base64') ?? null,
      }, request.signal)
    },
  }
}

export function getHyperdriveConnectionString(): string | null {
  return null
}

export function getReadModelCache(): CacheNamespace | null {
  return null
}

export function getCommerceQueue(): CommerceQueue | null {
  if (!bridgeConfig()) return null
  return {
    async send(message, options) {
      if (options?.delaySeconds) throw new Error('Delayed commerce queue messages are not supported by the edge bridge')
      const response = await bridgePost('/queue/commerce', message)
      if (!response.ok) throw new Error(`Commerce queue publish failed with HTTP ${response.status}`)
    },
  }
}
