'use client'

import Link from 'next/link'
import { useEffect, useRef } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Check, Copy, RotateCcw } from 'lucide-react'
import { Empty, LoadError, Notice } from '@/components/access-hub/ui'
import { listAddress, useCopied } from './hooks'
import type { ApiState, CardForm } from './hooks'

type HeaderProps = {
  title: string
  /** 所在列表。返回时保留离开前的筛选和页码 */
  parent?: { label: string; href: string }
  description?: ReactNode
  /** 标题旁的状态标签 */
  status?: ReactNode
  action?: ReactNode
}

export function PageHeader({ title, parent, description, status, action }: HeaderProps) {
  useEffect(() => { document.title = `${title} · AccessHub 管理后台` }, [title])
  return <header className="mb-5">
    {parent && <nav aria-label="面包屑" className="mb-2 text-xs text-muted-foreground"><ol className="flex min-w-0 items-center gap-1.5"><li className="shrink-0"><Link href={listAddress(parent.href)} className="inline-flex items-center rounded hover:text-foreground pointer-coarse:min-h-11">{parent.label}</Link></li><li aria-hidden>/</li><li aria-current="page" className="truncate">{title}</li></ol></nav>}
    <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><h1 className="min-w-0 text-xl font-semibold leading-7 [overflow-wrap:anywhere] sm:text-2xl sm:leading-8">{title}</h1>{status}</div>
        {description && <div className="mt-1 max-w-2xl text-sm text-muted-foreground text-pretty">{description}</div>}
      </div>
      {action && <div className="flex shrink-0 gap-2 max-md:[&>*]:flex-1">{action}</div>}
    </div>
  </header>
}

export type Tab = { href: string; label: string; current: boolean; count?: number }
/** 标签是链接：每个标签有自己的地址，可以刷新、收藏和后退。 */
export function Tabs({ label, items }: { label: string; items: Tab[] }) {
  const current = items.find((item) => item.current)?.href
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    const active = list.current?.querySelector<HTMLElement>('[aria-current]')
    if (list.current && active) list.current.scrollLeft = active.offsetLeft - (list.current.clientWidth - active.offsetWidth) / 2
  }, [current])
  return <nav aria-label={label} className="mb-5 border-b border-border">
    <ul ref={list} className="relative -mb-px flex overflow-x-auto [scrollbar-width:none]">{items.map((item) => <li key={item.href} className="shrink-0"><Link href={item.href} aria-current={item.current ? 'page' : undefined} className={`flex h-11 items-center gap-1.5 whitespace-nowrap border-b-2 px-4 text-sm transition-colors -outline-offset-2! ${item.current ? 'border-primary font-semibold text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>{item.label}{Boolean(item.count) && <span className="rounded-md bg-danger-soft px-1.5 text-2xs font-medium tabular-nums text-danger">{item.count}</span>}</Link></li>)}</ul>
  </nav>
}

/** 详情页：主栏放内容，1280 以上右侧 320px 放概要和关联对象。 */
export function DetailColumns({ children, aside }: { children: ReactNode; aside: ReactNode }) {
  return <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]"><div className="min-w-0 space-y-6">{children}</div><aside aria-label="概要" className="min-w-0 space-y-6">{aside}</aside></div>
}

export function Card({ title, description, action, children, flush = false }: { title: string; description?: ReactNode; action?: ReactNode; children: ReactNode; flush?: boolean }) {
  return <section aria-label={title} className="soft-card min-w-0 overflow-hidden">
    <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5"><div className="min-w-0"><h2 className="text-base font-semibold">{title}</h2>{description && <p className="mt-1 text-xs text-muted-foreground text-pretty">{description}</p>}</div>{action && <div className="shrink-0">{action}</div>}</div>
    <div className={flush ? 'mt-3' : 'px-5 pb-5 pt-4'}>{children}</div>
  </section>
}

/** 名称和值成对列出。值为空时不显示这一行。 */
export function Facts({ items }: { items: Array<[label: string, value: ReactNode]> }) {
  return <dl className="space-y-2.5 text-sm">{items.filter(([, value]) => value !== null && value !== undefined && value !== '').map(([label, value]) => <div key={label} className="flex items-baseline justify-between gap-4"><dt className="shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 text-right [overflow-wrap:anywhere]">{value}</dd></div>)}</dl>
}

/** 一行数字，用在概览和详情顶部。 */
export function Figures({ items }: { items: Array<{ label: string; value: ReactNode; detail?: string; href?: string }> }) {
  return <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">{items.map((item) => {
    const content = <><p className="text-xs text-muted-foreground">{item.label}</p><p className="mt-1 text-xl font-semibold tabular-nums [overflow-wrap:anywhere]">{item.value}</p>{item.detail && <p className="mt-0.5 text-2xs text-muted-foreground">{item.detail}</p>}</>
    return <li key={item.label} className="min-w-0">{item.href ? <Link href={item.href} className="soft-card block h-full px-4 py-3">{content}</Link> : <div className="soft-card h-full px-4 py-3">{content}</div>}</li>
  })}</ul>
}

export type RelatedItem = { key: string; label: ReactNode; detail?: ReactNode; href?: string; aside?: ReactNode }
export function RelatedList({ items, empty }: { items: RelatedItem[]; empty: string }) {
  if (!items.length) return <p className="text-sm text-muted-foreground">{empty}</p>
  return <ul className="-my-2 divide-y divide-border">{items.map((item) => <li key={item.key} className="flex items-center justify-between gap-3 py-2.5"><div className="min-w-0"><p className="text-sm font-medium [overflow-wrap:anywhere]">{item.href ? <Link href={item.href} className="rounded underline-offset-4 hover:text-primary hover:underline">{item.label}</Link> : item.label}</p>{item.detail && <p className="text-2xs text-muted-foreground [overflow-wrap:anywhere]">{item.detail}</p>}</div>{item.aside}</li>)}</ul>
}

export function CopyText({ value, label, children }: { value: string; label: string; children?: ReactNode }) {
  const { copied, copy } = useCopied()
  return <button type="button" onClick={() => void copy(value)} aria-label={`复制${label}`} title={`复制${label}`} className="group/copy inline-flex min-h-6 max-w-full items-center gap-1.5 rounded text-left hover:text-primary pointer-coarse:min-h-11"><span className="min-w-0 [overflow-wrap:anywhere]">{children ?? <code>{value}</code>}</span>{copied === value ? <Check size={13} aria-hidden className="shrink-0 text-success"/> : <Copy size={13} aria-hidden className="shrink-0 text-muted-foreground group-hover/copy:text-primary"/>}<span role="status" className="sr-only">{copied === value ? '已复制' : ''}</span></button>
}

/** 单独保存的一张表单卡片。没有改动时不能保存。 */
export function FormCard<T extends object>({ title, description, form, label = '保存', children }: { title: string; description?: ReactNode; form: CardForm<T>; label?: string; children: ReactNode }) {
  const submit = (event: FormEvent) => { event.preventDefault(); void form.submit() }
  return <form aria-label={title} onSubmit={submit} className="soft-card max-w-3xl">
    <div className="px-5 pt-5"><h2 className="text-base font-semibold">{title}</h2>{description && <p className="mt-1 text-xs text-muted-foreground text-pretty">{description}</p>}</div>
    <fieldset disabled={form.saving} className="min-w-0 space-y-5 px-5 py-5">{children}</fieldset>
    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border px-5 py-3">
      <div className="mr-auto min-w-0">{form.notice ? <Notice value={form.notice}/> : <p role="status" className="text-xs text-muted-foreground">{form.dirty ? '有未保存的修改' : ''}</p>}</div>
      {form.dirty && <button type="button" disabled={form.saving} onClick={form.reset} className="btn btn-ghost"><RotateCcw size={15} aria-hidden/>还原</button>}
      <button disabled={form.saving || !form.dirty} className="btn btn-primary">{form.saving ? '正在保存…' : label}</button>
    </div>
  </form>
}

/** 创建后不能修改的字段。 */
export function ReadOnlyField({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div><p className="mb-1 text-sm font-medium">{label}</p><CopyText value={value} label={label}/>{hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}</div>
}

export function DangerCard({ children }: { children: ReactNode }) {
  return <section aria-label="危险操作" className="soft-card max-w-3xl" data-tone="coral"><h2 className="px-5 pt-5 text-base font-semibold">危险操作</h2><div className="divide-y divide-border px-5 pb-2 pt-1">{children}</div></section>
}
export function DangerRow({ title, detail, children }: { title: string; detail: string; children: ReactNode }) {
  return <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="text-sm font-medium">{title}</p><p className="mt-0.5 text-xs text-muted-foreground text-pretty">{detail}</p></div><div className="shrink-0 [&>*]:max-sm:w-full">{children}</div></div>
}

export function DetailSkeleton() {
  return <div role="status"><span className="sr-only">正在加载</span><div className="animate-pulse"><div className="h-4 w-32 rounded bg-muted"/><div className="mt-3 h-8 w-64 max-w-full rounded bg-muted"/><div className="mt-7 h-px bg-border"/></div><div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]"><div className="soft-card h-72 animate-pulse"/><div className="soft-card h-48 animate-pulse"/></div></div>
}

/** 详情页还没有内容时的三种情况：读取中、读取失败、对象不存在。 */
export function DetailFallback({ state, name, parent }: { state: Pick<ApiState<unknown>, 'data' | 'error' | 'missing' | 'reload'>; name: string; parent: { label: string; href: string } }) {
  if (state.data || state.missing) return <Empty title={`没有找到这个${name}`} detail="它可能已被删除，或者地址有误。" action={<Link href={listAddress(parent.href)} className="btn btn-secondary">返回{parent.label}</Link>}/>
  return state.error ? <LoadError message={state.error} onRetry={() => void state.reload()}/> : <DetailSkeleton/>
}
