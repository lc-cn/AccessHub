'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search, X } from 'lucide-react'
import { Empty, LoadError, NoMatches } from '@/components/access-hub/ui'
import { formatDay, formatFull, formatTime } from './format'
import type { ListState } from './hooks'

export type Option = { value: string; label: string }

/** 搜索、筛选、清除筛选，右侧是结果数量。 */
export function Toolbar({ list, placeholder, total, children }: { list: ListState; placeholder?: string; total: number | undefined; children?: ReactNode }) {
  return <div className="mb-3 flex flex-wrap items-center gap-3">
    {placeholder && <SearchBox list={list} placeholder={placeholder}/>}
    {children}
    {list.active && <button type="button" onClick={list.clear} className="btn btn-ghost px-3"><X size={15} aria-hidden/>清除筛选</button>}
    <p role="status" className="ml-auto text-xs tabular-nums text-muted-foreground">{total === undefined ? '' : `共 ${total.toLocaleString('zh-CN')} 项`}</p>
  </div>
}

function SearchBox({ list, placeholder }: { list: ListState; placeholder: string }) {
  const saved = list.get('q')
  const { set } = list
  const [text, setText] = useState(saved)
  const input = useRef<HTMLInputElement>(null)
  const sent = useRef(saved)
  // The address can change by itself: back, forward, or the button that clears the filters.
  useEffect(() => { if (saved !== sent.current) { sent.current = saved; setText(saved) } }, [saved])
  useEffect(() => {
    if (text.trim() === sent.current) return
    const timer = setTimeout(() => { sent.current = text.trim(); set({ q: sent.current }, { replace: true }) }, 250)
    return () => clearTimeout(timer)
  }, [set, text])
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select, [role="dialog"]'))) return
      event.preventDefault(); input.current?.focus()
    }
    document.addEventListener('keydown', focus)
    return () => document.removeEventListener('keydown', focus)
  }, [])
  return <div className="relative w-full min-w-0 sm:w-80">
    <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/>
    <input ref={input} type="search" aria-label={placeholder} aria-keyshortcuts="/" value={text} onChange={(event) => setText(event.target.value)} placeholder={placeholder} className="access-input px-10 [&::-webkit-search-cancel-button]:hidden"/>
    {text && <button type="button" aria-label="清除搜索" onClick={() => { setText(''); input.current?.focus() }} className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-xl text-muted-foreground hover:text-foreground"><X size={16} aria-hidden/></button>}
  </div>
}

/** 筛选下拉，直接显示当前值。第一项是不筛选。 */
export function Filter({ list, name, label, all, options }: { list: ListState; name: string; label: string; all: string; options: Option[] }) {
  const value = list.get(name)
  return <select aria-label={label} value={value} onChange={(event) => list.set({ [name]: event.target.value })} className={`access-input w-auto max-w-full max-sm:flex-1 ${value ? 'border-primary font-medium' : ''}`}>
    <option value="">{all}</option>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select>
}

/** 状态筛选的选项，带上每种状态的数量。 */
export const statusOptions = (labels: Record<string, { label: string }>, counts: Record<string, number> | undefined, only = Object.keys(labels)): Option[] =>
  only.map((value) => ({ value, label: `${labels[value].label}${counts ? `（${(counts[value] ?? 0).toLocaleString('zh-CN')}）` : ''}` }))

export function Day({ value, time = false }: { value: string | null; time?: boolean }) {
  return value ? <time dateTime={value} title={formatFull(value)} className="whitespace-nowrap tabular-nums">{(time ? formatTime : formatDay)(value)}</time> : <span className="text-muted-foreground">—</span>
}

/** 对象名和第二行说明。 */
export function NameCell({ href, name, detail }: { href?: string; name: ReactNode; detail?: ReactNode }) {
  return <div className="min-w-0"><p className="font-medium [overflow-wrap:anywhere]">{href ? <Link href={href} className="rounded underline-offset-4 hover:text-primary hover:underline">{name}</Link> : name}</p>{detail && <div className="mt-0.5 text-2xs text-muted-foreground [overflow-wrap:anywhere]">{detail}</div>}</div>
}

export type Column<T> = {
  /** 列名，也是手机卡片里的字段名 */
  label: string
  cell: (row: T) => ReactNode
  /** 可以按这个字段排序 */
  sort?: string
  numeric?: boolean
  /** 行尾操作，列名只给读屏 */
  action?: boolean
}

export type Selection<T> = {
  selected: ReadonlySet<string>
  change: (next: Set<string>) => void
  nameOf: (row: T) => string
  /** 不能选中的原因 */
  blocked?: (row: T) => string
}

type TableProps<T> = {
  label: string
  rows: T[]
  columns: Column<T>[]
  list?: ListState
  /** 默认排序，例如 -createdAt */
  defaultSort?: string
  href?: (row: T) => string
  selection?: Selection<T>
  busy?: boolean
}

export function DataTable<T extends { id: string }>({ label, rows, columns, list, defaultSort = '', href, selection, busy }: TableProps<T>) {
  const router = useRouter()
  const sort = list?.get('sort') || defaultSort
  const open = (event: MouseEvent, row: T) => {
    if (!href || event.defaultPrevented || (event.target as Element).closest('a, button, input, select, label, [role="dialog"], [role="alertdialog"]') || !event.currentTarget.contains(event.target as Node)) return
    if (window.getSelection()?.toString()) return
    if (event.metaKey || event.ctrlKey) window.open(href(row), '_blank', 'noopener')
    else router.push(href(row))
  }
  const selectable = selection ? rows.filter((row) => !selection.blocked?.(row)) : []
  const chosen = selectable.filter((row) => selection!.selected.has(row.id)).length
  const toggle = (id: string, on: boolean) => { const next = new Set(selection!.selected); if (on) next.add(id); else next.delete(id); selection!.change(next) }
  return <div className="soft-card overflow-hidden">
    {selection && selectable.length > 0 && <label className="flex min-h-11 items-center justify-end gap-3 border-b border-border px-4 text-xs text-muted-foreground md:hidden">选择本页<SelectAll chosen={chosen} total={selectable.length} onChange={(on) => selection.change(new Set(on ? selectable.map((row) => row.id) : []))}/></label>}
    <table aria-label={label} aria-busy={busy || undefined} className={`data-table ${busy ? 'opacity-60' : ''}`}>
      <thead><tr>
        {selection && <th className="w-12"><SelectAll chosen={chosen} total={selectable.length} onChange={(on) => selection.change(new Set(on ? selectable.map((row) => row.id) : []))}/></th>}
        {columns.map((column) => {
          const direction = column.sort && sort.replace(/^-/, '') === column.sort ? sort.startsWith('-') ? 'descending' : 'ascending' : undefined
          const Arrow = direction === 'descending' ? ArrowDown : direction === 'ascending' ? ArrowUp : ArrowUpDown
          return <th key={column.label} scope="col" aria-sort={column.sort ? direction ?? 'none' : undefined} data-align={column.numeric || column.action ? 'right' : undefined}>
            {column.action ? <span className="sr-only">{column.label}</span> : column.sort && list ? <button type="button" onClick={() => { const next = direction === 'descending' ? column.sort! : `-${column.sort}`; list.set({ sort: next === defaultSort ? '' : next }) }} className={`-mx-1.5 inline-flex min-h-8 items-center gap-1 rounded-md px-1.5 hover:text-foreground ${direction ? 'text-foreground' : ''}`}>{column.label}<Arrow size={13} aria-hidden/></button> : column.label}
          </th>
        })}
      </tr></thead>
      <tbody>{rows.map((row) => {
        const reason = selection?.blocked?.(row)
        return <tr key={row.id} onClick={(event) => open(event, row)} data-link={href ? '' : undefined} data-selected={selection?.selected.has(row.id) || undefined}>
          {selection && <td data-select="" title={reason || undefined}><input type="checkbox" aria-label={reason ? `不能选择 ${selection.nameOf(row)}：${reason}` : `选择 ${selection.nameOf(row)}`} disabled={Boolean(reason)} checked={selection.selected.has(row.id)} onChange={(event) => toggle(row.id, event.target.checked)} className="size-4 accent-primary"/></td>}
          {columns.map((column) => <td key={column.label} data-label={column.action ? undefined : column.label} data-align={column.numeric || column.action ? 'right' : undefined} data-action={column.action ? '' : undefined} className={column.numeric ? 'tabular-nums' : undefined}>{column.cell(row)}</td>)}
        </tr>
      })}</tbody>
    </table>
  </div>
}

function SelectAll({ chosen, total, onChange }: { chosen: number; total: number; onChange: (on: boolean) => void }) {
  return <input type="checkbox" aria-label="选择本页全部" disabled={!total} checked={total > 0 && chosen === total} ref={(input) => { if (input) input.indeterminate = chosen > 0 && chosen < total }} onChange={(event) => onChange(event.target.checked)} className="size-4 accent-primary"/>
}

/** 选中的行。换页、搜索或筛选后，看不见的行不再选中。 */
export function useSelection(address: string) {
  const [state, setState] = useState<{ address: string; ids: ReadonlySet<string> }>({ address, ids: new Set() })
  const selected = useMemo(() => state.address === address ? state.ids : new Set<string>(), [address, state])
  return { selected, change: (ids: Set<string>) => setState({ address, ids }), clear: () => setState({ address, ids: new Set() }) }
}

/** 选中后出现在底部的操作条。 */
export function SelectionBar({ count, onClear, busy, children }: { count: number; onClear: () => void; busy?: string; children: ReactNode }) {
  useEffect(() => {
    if (!count) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy && !document.querySelector('[role="dialog"], [role="alertdialog"]')) onClear() }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [busy, count, onClear])
  return <><p role="status" className="sr-only">{count ? busy || `已选 ${count} 项` : ''}</p>{count > 0 && <><div aria-hidden className="h-24"/><div role="group" aria-label="批量操作" className="glass glass-strong fixed! inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-20 mx-auto flex max-w-xl flex-wrap items-center gap-2 rounded-2xl px-4 py-2.5 lg:left-[18.5rem]"><p className="mr-auto text-sm font-medium tabular-nums">{busy || `已选 ${count} 项`}</p>{children}<button type="button" disabled={Boolean(busy)} onClick={onClear} className="btn btn-ghost px-3">取消选择</button></div></>}</>
}

export function Pagination({ list, page, pageSize, total }: { list: ListState; page: number; pageSize: number; total: number }) {
  const pages = Math.ceil(total / pageSize)
  if (pages <= 1 && page === 1) return null
  const go = (next: number) => { list.set({ page: next === 1 ? '' : String(next) }); document.getElementById('main-content')?.scrollIntoView({ block: 'start' }); window.scrollTo({ top: 0 }) }
  return <nav aria-label="分页" className="mt-4 flex items-center justify-between gap-3 sm:justify-end"><p className="text-xs tabular-nums text-muted-foreground">第 {page} 页，共 {Math.max(1, pages)} 页</p><div className="flex gap-2"><button type="button" disabled={page <= 1} onClick={() => go(Math.min(page - 1, Math.max(1, pages)))} className="btn btn-secondary px-3"><ChevronLeft size={15} aria-hidden/>上一页</button><button type="button" disabled={page >= pages} onClick={() => go(page + 1)} className="btn btn-secondary px-3">下一页<ChevronRight size={15} aria-hidden/></button></div></nav>
}

type ListViewProps<T> = TableProps<T> & {
  list: ListState
  data: { items: T[]; total: number; page: number; pageSize: number } | null
  error: string
  loading: boolean
  onRetry: () => void
  /** 一条都没有时的说明和第一步 */
  empty: { title: string; detail: string; action?: ReactNode }
}
/** 列表的数据区：读取中、读取失败、还没有数据、没有匹配，或表格加分页。 */
export function ListView<T extends { id: string }>({ data, error, loading, onRetry, empty, ...table }: Omit<ListViewProps<T>, 'rows' | 'busy'>) {
  if (!data) return error ? <LoadError message={error} onRetry={onRetry}/> : <TableSkeleton/>
  const { list } = table
  return <>
    {error && <p role="alert" className="mb-3 rounded-xl bg-danger-soft px-3 py-2.5 text-sm text-danger">没有读取到最新数据，下面是之前的内容。{error}</p>}
    {data.items.length ? <DataTable {...table} rows={data.items} busy={loading}/> : loading ? <TableSkeleton/> : list.active ? <NoMatches query={list.get('q')} onClear={list.clear}/> : data.page > 1 ? <Empty title="这一页没有内容" action={<button type="button" onClick={() => list.set({ page: '' })} className="btn btn-secondary">回到第一页</button>}/> : <Empty {...empty}/>}
    <Pagination list={list} page={data.page} pageSize={data.pageSize} total={data.total}/>
  </>
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return <div role="status" className="soft-card overflow-hidden"><span className="sr-only">正在加载</span><div className="h-10 border-b border-border"/>{Array.from({ length: rows }).map((_, index) => <div key={index} className="flex h-[3.25rem] animate-pulse items-center gap-6 border-b border-border px-4 last:border-0"><div className="h-3.5 w-1/3 rounded bg-muted"/><div className="h-3.5 w-1/5 rounded bg-muted"/><div className="ml-auto h-3.5 w-20 rounded bg-muted"/></div>)}</div>
}
