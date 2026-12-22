import type { ReactNode } from 'react'
import { AlertCircle, CheckCircle2, Info, type LucideIcon } from 'lucide-react'
import { PageHeading } from '@/components/shell/page-heading'

export function PageIntro({ icon, title, description, action }: { icon?: LucideIcon; title: string; description: string; action?: ReactNode }) {
  return <PageHeading icon={icon} title={title} description={description} action={action}/>
}

export function Panel({ title, description, children, className = '' }: { title?: string; description?: string; children: ReactNode; className?: string }) {
  return <section className={`soft-card p-5 sm:p-6 ${className}`}>{title && <div className="mb-5"><h3 className="font-semibold tracking-tight text-foreground">{title}</h3>{description && <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground text-pretty">{description}</p>}</div>}{children}</section>
}

export function EmptyState({ children }: { children: ReactNode }) { return <div className="rounded-2xl border border-dashed border-border bg-muted/60 px-6 py-10 text-center text-sm text-muted-foreground">{children}</div> }

export function Status({ children, tone = 'slate' }: { children: ReactNode; tone?: 'green' | 'blue' | 'amber' | 'rose' | 'slate' }) {
  const colors = { green: 'bg-success-soft text-success', blue: 'bg-aqua-soft text-aqua', amber: 'bg-warning-soft text-warning', rose: 'bg-danger-soft text-danger', slate: 'bg-muted text-foreground/80' }
  return <span className={`inline-flex shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-2xs font-medium ${colors[tone]}`}>{children}</span>
}

export function Feedback({ tone, children }: { tone: 'success' | 'error' | 'info'; children: ReactNode }) {
  const styles = { success: 'border-success/30 bg-success-soft text-success', error: 'border-danger/30 bg-danger-soft text-danger', info: 'border-primary/40 bg-primary-soft text-aqua' }
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'error' ? AlertCircle : Info
  return <div role={tone === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm ${styles[tone]}`}><Icon size={15} className="mt-0.5 shrink-0"/>{children}</div>
}

export const primaryButton = 'btn btn-primary'
export const secondaryButton = 'btn btn-secondary'
export const dangerButton = 'btn btn-danger'

export function formatDate(value: Date | string | null | undefined, includeTime = false) {
  if (!value) return '无限期'
  return new Intl.DateTimeFormat('zh-CN', includeTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(new Date(value))
}

export function formatLimit(value: number, suffix = '次') { return value === -1 ? '无限制' : `${value.toLocaleString('zh-CN')} ${suffix}` }
