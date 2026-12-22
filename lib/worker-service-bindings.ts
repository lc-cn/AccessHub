import { listPrivateServices } from './private-services.ts'

export type WorkerServiceBindingOption = {
  binding: string
  service: string
  label: string
}

/**
 * Worker services declared in wrangler.jsonc. Keep this list aligned with its
 * `services` bindings and with workers/edge.
 */
const declaredBindings: readonly WorkerServiceBindingOption[] = [
  { binding: 'QQSIGN', service: 'qsign', label: 'QQSign' },
]

/** Private upstreams an administrator may select: Worker bindings plus PRIVATE_SERVICES. */
export function listServiceBindings(): WorkerServiceBindingOption[] {
  let configured: WorkerServiceBindingOption[] = []
  try {
    configured = listPrivateServices().map(({ binding }) => ({ binding, service: 'private', label: binding }))
  } catch (error) {
    // Keep the admin catalog usable; the gateway still reports the affected services as unavailable.
    console.error('[private-services]', error instanceof Error ? error.message : error)
  }
  return [...declaredBindings, ...configured]
}

export function hasWorkerServiceBinding(binding: string | null) {
  return Boolean(binding && listServiceBindings().some((item) => item.binding === binding))
}
