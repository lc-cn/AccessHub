'use client'

import { useMemo, useState } from 'react'
import type { FormEvent, ReactElement, ReactNode } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Search, X } from 'lucide-react'
import { messageOf, reauthenticateFor } from './hooks'

type FormDialogProps = {
  trigger: ReactElement
  title: string
  description?: ReactNode
  submitLabel: string
  pendingLabel: string
  disabled?: boolean
  tone?: 'primary' | 'danger'
  onOpen?: () => void
  /** 抛出错误时弹窗保持打开并显示错误文字 */
  onSubmit: () => Promise<void>
  children: ReactNode
}

/** 新建对象等短表单。手机上贴底，桌面居中。 */
export function FormDialog({ trigger, title, description, submitLabel, pendingLabel, disabled, tone = 'primary', onOpen, onSubmit, children }: FormDialogProps) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault(); event.stopPropagation(); setPending(true); setError('')
    try { await onSubmit(); setOpen(false) }
    catch (reason) { if (!reauthenticateFor(reason)) setError(messageOf(reason)) }
    finally { setPending(false) }
  }
  return <Dialog.Root open={open} onOpenChange={(next) => { if (pending) return; setError(''); if (next) onOpen?.(); setOpen(next) }}>
    <Dialog.Trigger render={trigger}/>
    <Dialog.Portal>
      <Dialog.Backdrop className="fixed inset-0 z-40 bg-overlay transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0"/>
      <Dialog.Popup className="glass glass-strong fixed! inset-x-3 bottom-3 z-50 flex max-h-[calc(100dvh-1.5rem)] flex-col rounded-3xl transition-[translate,scale,opacity] duration-200 ease-(--ease) outline-none data-ending-style:opacity-0 data-ending-style:duration-100 data-starting-style:opacity-0 max-sm:data-starting-style:translate-y-6 sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:w-[32rem] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:data-starting-style:scale-95">
        <div className="flex items-start justify-between gap-4 px-6 pb-3 pt-5"><div className="min-w-0"><Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>{description && <Dialog.Description className="mt-1 text-sm text-muted-foreground">{description}</Dialog.Description>}</div><Dialog.Close disabled={pending} aria-label="关闭" className="btn btn-ghost btn-icon -mr-3 -mt-2 shrink-0"><X size={17} aria-hidden/></Dialog.Close></div>
        <form onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-col">
          <fieldset disabled={pending} className="min-h-0 min-w-0 space-y-4 overflow-y-auto px-6 py-2">{children}</fieldset>
          <div className="px-6 pb-6 pt-4">{error && <p role="alert" className="mb-4 rounded-xl bg-danger-soft px-3 py-2.5 text-sm text-danger">{error}</p>}<div className="grid gap-2 sm:flex sm:justify-end"><Dialog.Close disabled={pending} className="btn btn-secondary">取消</Dialog.Close><button disabled={pending || disabled} className={`btn max-sm:order-first ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}>{pending ? pendingLabel : submitLabel}</button></div></div>
        </form>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
}

export type Choice = { id: string; label: string; detail?: string }
/** 从多项里挑选，带搜索和已选数量。 */
export function PickerDialog({ trigger, title, description, choices, chosen, searchLabel, submitLabel, onSave }: { trigger: ReactElement; title: string; description?: ReactNode; choices: Choice[]; chosen: string[]; searchLabel: string; submitLabel: string; onSave: (ids: string[]) => Promise<void> }) {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set(chosen))
  const [query, setQuery] = useState('')
  const words = query.trim().toLowerCase()
  const visible = useMemo(() => choices.filter((choice) => !words || `${choice.label} ${choice.detail ?? ''}`.toLowerCase().includes(words)), [choices, words])
  const unchanged = ids.size === chosen.length && chosen.every((id) => ids.has(id))
  return <FormDialog trigger={trigger} title={title} description={description} submitLabel={submitLabel} pendingLabel="正在保存…" disabled={unchanged} onOpen={() => { setIds(new Set(chosen)); setQuery('') }} onSubmit={() => onSave([...ids])}>
    <div className="relative"><Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/><input type="search" aria-label={searchLabel} placeholder={searchLabel} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} className="access-input pl-10"/></div>
    <p role="status" className="text-xs text-muted-foreground">已选 {ids.size} 项，共 {choices.length} 项</p>
    {visible.length ? <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-xl border border-border bg-card">{visible.map((choice) => <li key={choice.id}><label className="flex min-h-12 cursor-pointer items-center gap-3 px-4 py-2 hover:bg-muted/50"><input type="checkbox" checked={ids.has(choice.id)} onChange={(event) => setIds((current) => { const next = new Set(current); if (event.target.checked) next.add(choice.id); else next.delete(choice.id); return next })} className="size-4 shrink-0 accent-primary"/><span className="min-w-0"><span className="block text-sm [overflow-wrap:anywhere]">{choice.label}</span>{choice.detail && <span className="block text-2xs text-muted-foreground [overflow-wrap:anywhere]">{choice.detail}</span>}</span></label></li>)}</ul> : <p className="rounded-xl border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">没有匹配的结果</p>}
  </FormDialog>
}
