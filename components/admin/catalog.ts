import type { AdminPlan, AfdianMapping, ApiService, Permission, ProjectOption, Sku, WorkerServiceBinding } from '@/components/access-hub/types'

/** What the admin catalog endpoints answer. Each fills the lists its page needs and leaves the others empty. */
export type Catalog = {
  plans: Array<AdminPlan & { subscriberCount: number }>
  projects: ProjectOption[]
  afdianMappings: AfdianMapping[]
  skus: Sku[]
  services: ApiService[]
  permissions: Permission[]
  workerBindings: WorkerServiceBinding[]
  afadianWebhookConfigured: boolean
  afadianMessengerConfigured?: boolean
}
