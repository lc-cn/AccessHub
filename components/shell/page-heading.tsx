import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

export type Tone = 'jade' | 'aqua' | 'amber' | 'coral' | 'rose' | 'moss'

export function PageHeading({ title, description, icon: Icon, action }: { title: string; description?: string; icon?: LucideIcon; action?: ReactNode }) {
  return <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
    <div className="flex min-w-0 items-start gap-4">
      {Icon && <span className="hidden size-12 shrink-0 place-items-center rounded-2xl bg-tone-soft text-tone sm:grid"><Icon size={22} strokeWidth={1.8} aria-hidden/></span>}
      <div className="min-w-0"><h1 className="text-xl font-semibold leading-7 sm:text-2xl sm:leading-8">{title}</h1>{description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground text-pretty">{description}</p>}</div>
    </div>
    {action && <div className="shrink-0">{action}</div>}
  </header>
}
