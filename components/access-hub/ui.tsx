'use client'

import Link from 'next/link'
import { useEffect, useId } from 'react'
import type { ReactNode } from 'react'
import { Switch } from '@base-ui/react/switch'
import { ArrowLeft, CircleAlert, CircleCheck, RefreshCw, RotateCcw, Save, Search, X } from 'lucide-react'

export type NoticeValue = { tone: 'success' | 'error'; text: string }

/** 列表页顶部一行：左侧搜索，右侧主操作；手机上依次撑满宽度。 */
export function ListToolbar({ query, setQuery, placeholder, children }: { query: string; setQuery: (value: string) => void; placeholder: string; children?: ReactNode }) {
  return <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center"><SearchField value={query} onChange={setQuery} placeholder={placeholder}/>{children}</div>
}

export function SearchField({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return <div className="relative min-w-0 flex-1">
    <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/>
    <input type="search" aria-label={placeholder} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} className="access-input px-10 [&::-webkit-search-cancel-button]:hidden"/>
    {value && <button type="button" aria-label="清除搜索" onClick={() => onChange('')} className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-xl text-muted-foreground hover:text-foreground"><X size={16} aria-hidden/></button>}
  </div>
}

export function Metric({ icon, label, value, alert = false }: { icon?: ReactNode; label: string; value: number; alert?: boolean }) {
  return <div className="soft-card px-4 py-3"><div className={`flex items-center gap-2 text-2xs ${alert ? 'text-danger' : 'text-muted-foreground'}`}>{icon && <span aria-hidden className={alert ? undefined : 'text-tone'}>{icon}</span>}<span className="min-w-0 truncate">{label}</span></div><p className={`mt-1.5 text-xl font-semibold tabular-nums ${alert ? 'text-danger' : ''}`}>{value.toLocaleString('zh-CN')}</p></div>
}

export function Notice({ value }: { value: NoticeValue }) {
  const Icon = value.tone === 'success' ? CircleCheck : CircleAlert
  return <p role={value.tone === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2 rounded-xl px-3 py-2.5 text-sm ${value.tone === 'success' ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`}><Icon size={16} aria-hidden className="mt-0.5 shrink-0"/>{value.text}</p>
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div role="alert" className="soft-card px-6 py-12 text-center"><CircleAlert size={24} aria-hidden className="mx-auto text-danger"/><p className="mt-3 text-sm font-medium">没有读取到数据</p><p className="mt-1 text-sm text-muted-foreground">{message}</p><button type="button" onClick={onRetry} className="btn btn-secondary mt-5"><RefreshCw size={15} aria-hidden/>重试</button></div>
}

export function Empty({ title, detail, action }: { title: string; detail?: string; action?: ReactNode }) {
  return <div className="soft-card px-6 py-12 text-center"><p className="text-sm font-medium">{title}</p>{detail && <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{detail}</p>}{action && <div className="mt-5">{action}</div>}</div>
}

export function NoMatches({ query, onClear }: { query?: string; onClear: () => void }) {
  return <Empty title={query ? `没有匹配“${query}”的结果` : '没有符合条件的结果'} detail="换一个关键词，或清除条件后再看。" action={<button type="button" onClick={onClear} className="btn btn-secondary">清除条件</button>}/>
}

export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return <div role="status" className="space-y-3"><span className="sr-only">正在加载</span>{Array.from({ length: rows }).map((_, index) => <div key={index} className="soft-card p-5"><div className="animate-pulse"><div className="h-4 w-40 max-w-1/2 rounded bg-muted"/><div className="mt-3 h-3 w-64 max-w-3/4 rounded bg-muted"/><div className="mt-4 h-3 w-1/3 rounded bg-muted"/></div></div>)}</div>
}

export function FormSkeleton() {
  return <div role="status" className="soft-card mx-auto max-w-3xl p-6 sm:p-8"><span className="sr-only">正在加载</span><div className="animate-pulse space-y-6"><div className="h-6 w-48 rounded bg-muted"/>{[1, 2, 3, 4].map((item) => <div key={item}><div className="h-3 w-20 rounded bg-muted"/><div className="mt-2 h-10 rounded-xl bg-muted"/></div>)}</div></div>
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="mb-4 inline-flex min-h-8 items-center gap-2 rounded-lg text-sm text-muted-foreground transition-colors hover:text-foreground"><ArrowLeft size={16} aria-hidden/>{children}</Link>
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="block"><span className="mb-2 block text-sm font-medium">{label}</span>{children}{hint && <span className="mt-1.5 block text-xs text-muted-foreground">{hint}</span>}</label>
}

export function Toggle({ checked, onChange, title, detail, disabled }: { checked: boolean; onChange: (checked: boolean) => void; title: string; detail: string; disabled?: boolean }) {
  const id = useId()
  return <div className={`mt-5 flex items-center justify-between gap-4 rounded-xl border px-4 py-3 transition-colors ${checked ? 'border-primary/40 bg-primary-soft/50' : 'border-border'}`}>
    <span className="min-w-0"><span id={id} className="block text-sm font-medium">{title}</span><span id={`${id}-detail`} className="mt-0.5 block text-xs text-muted-foreground">{detail}</span></span>
    <Switch.Root checked={checked} disabled={disabled} onCheckedChange={onChange} aria-labelledby={id} aria-describedby={`${id}-detail`} className="relative h-6 w-11 shrink-0 cursor-pointer rounded-full bg-input transition-colors duration-150 after:absolute after:-inset-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-checked:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-50"><Switch.Thumb className="block size-5 translate-x-0.5 rounded-full bg-card shadow-sm transition-transform duration-150 data-checked:translate-x-[1.375rem]"/></Switch.Root>
  </div>
}

/** 编辑页底部操作条：长表单滚动时贴在底部；有未保存修改时，关闭或刷新页面会先提醒。 */
export function EditorActions({ dirty, saving, onReset, label }: { dirty: boolean; saving: boolean; onReset: () => void; label: string }) {
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  return <div className={`mt-7 flex items-center gap-2 rounded-2xl border border-border bg-card p-3 ${dirty ? 'sticky bottom-3 z-[5] shadow-(--float-shadow)' : ''}`}>
    <p role="status" className="min-w-0 flex-1 truncate px-1 text-xs text-muted-foreground">{dirty ? '有未保存的修改' : ''}</p>
    {dirty && <button type="button" disabled={saving} onClick={onReset} className="btn btn-ghost"><RotateCcw size={15} aria-hidden/>重置</button>}
    <button disabled={saving || !dirty} className="btn btn-primary"><Save size={15} aria-hidden/>{saving ? '正在保存…' : label}</button>
  </div>
}
