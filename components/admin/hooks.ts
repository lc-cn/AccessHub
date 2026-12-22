'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AdminListItem, AdminListPage, AdminListResource } from '@/lib/admin-lists'
import type { NoticeValue } from '@/components/access-hub/ui'
import { useWorkspaceRefresh } from '@/components/access-hub/workspace-data'
import { HttpError, requestJson } from '@/lib/http-client'

/** Dates arrive as text. */
export type Json<T> = T extends Date ? string : T extends Array<infer Item> ? Array<Json<Item>> : T extends object ? { [Key in keyof T]: Json<T[Key]> } : T
export type ListItem<R extends AdminListResource> = Json<AdminListItem<R>>

export const messageOf = (error: unknown, fallback = '操作没有完成，请稍后重试') => error instanceof Error ? error.message : fallback

export const sendJson = <T = unknown>(url: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown) =>
  requestJson<T>(url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })

const returnKey = 'accesshub:confirmed-return'
/** True once after the admin comes back from confirming their identity: the action they wanted has not run yet. */
export function takeConfirmedReturn() {
  const path = sessionStorage.getItem(returnKey)
  if (path === null) return false
  sessionStorage.removeItem(returnKey)
  return path === window.location.pathname
}

/** Sends the admin to confirm their identity when the server asks for it. True when the page is being left. */
export function reauthenticateFor(error: unknown) {
  if (!messageOf(error, '').includes('近期')) return false
  sessionStorage.setItem(returnKey, window.location.pathname)
  window.location.assign(`/reauthenticate?next=${encodeURIComponent(window.location.pathname)}`)
  return true
}

/** The last answers, shown at once when a page is opened again while the new answer is on its way. */
const answers = new Map<string, unknown>()
const maxAnswers = 60

export type ApiState<T> = { data: T | null; error: string; missing: boolean; loading: boolean; reload: () => Promise<void> }

/** Reads `url`, and reads it again when it changes or the admin refreshes. The previous data stays until the new arrives. */
export function useApi<T>(url: string): ApiState<T> {
  const [state, setState] = useState<{ data: T | null; error: string; missing: boolean; loading: boolean }>({ data: null, error: '', missing: false, loading: true })
  const latest = useRef(0)
  const reload = useCallback(async () => {
    const request = ++latest.current
    const known = answers.get(url) as T | undefined
    setState((current) => ({ ...current, data: known ?? current.data, loading: true }))
    try {
      const data = await requestJson<T>(url, { cache: 'no-store' })
      answers.delete(url); answers.set(url, data)
      if (answers.size > maxAnswers) answers.delete(answers.keys().next().value!)
      if (request === latest.current) setState({ data, error: '', missing: false, loading: false })
    } catch (error) {
      if (request !== latest.current) return
      const status = error instanceof HttpError ? error.status : 0
      if (status === 401) return window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`)
      setState((current) => ({ data: status === 404 ? null : current.data, error: messageOf(error, '读取失败'), missing: status === 404, loading: false }))
    }
  }, [url])
  useEffect(() => { void reload(); return () => { latest.current++ } }, [reload])
  useWorkspaceRefresh(reload)
  return { ...state, reload }
}

export type ListState = {
  get: (name: string) => string
  /** Changes the address. An empty value removes the parameter, and any change but a page turn returns to page 1. */
  set: (patch: Record<string, string>, options?: { replace?: boolean }) => void
  clear: () => void
  active: boolean
}

/** Where each list was left, so that breadcrumbs lead back to the same search and page. */
const listAddresses = new Map<string, string>()
export const listAddress = (href: string) => listAddresses.get(href) ?? href

/** The search, filters, order and page of a list, all kept in the address. `home` is its address without any of them. */
export function useListState(home: string): ListState {
  const params = useSearchParams()
  const pathname = usePathname()
  const search = params.toString()
  useEffect(() => { listAddresses.set(home, search ? `${pathname}?${search}` : pathname) }, [home, pathname, search])
  const set = useCallback((patch: Record<string, string>, { replace = false } = {}) => {
    const next = new URLSearchParams(window.location.search)
    if (!('page' in patch)) next.delete('page')
    for (const [name, value] of Object.entries(patch)) if (value) next.set(name, value); else next.delete(name)
    const address = `${window.location.pathname}${next.size ? `?${next}` : ''}`
    // The list reads its data on the client, so a change needs no answer from the page itself.
    window.history[replace ? 'replaceState' : 'pushState'](null, '', address)
  }, [])
  const names = [...params.keys()].filter((name) => !['tab', 'sort', 'page'].includes(name))
  return {
    get: (name) => params.get(name) ?? '',
    set,
    clear: () => set(Object.fromEntries(names.map((name) => [name, '']))),
    active: names.length > 0,
  }
}

/** One page of a list that the server searches, filters and sorts. */
export function useAdminList<R extends AdminListResource>(resource: R, list: ListState, fixed: Record<string, string> = {}) {
  const query = new URLSearchParams()
  for (const name of ['q', 'status', 'plan', 'sort', 'page']) if (list.get(name)) query.set(name, list.get(name))
  for (const [name, value] of Object.entries(fixed)) query.set(name, value)
  return useApi<AdminListPage<ListItem<R>>>(`/api/admin/${resource}${query.size ? `?${query}` : ''}`)
}

export const clientPageSize = 20
/** Searches, sorts and pages a list that is loaded whole. */
export function pageOf<T>(items: T[], list: ListState, text: (item: T) => string, sorts: Record<string, (item: T) => string | number> = {}, filter: (item: T) => boolean = () => true) {
  const words = list.get('q').trim().toLowerCase()
  const matches = items.filter((item) => filter(item) && (!words || text(item).toLowerCase().includes(words)))
  const sort = list.get('sort')
  const by = Object.hasOwn(sorts, sort.replace(/^-/, '')) ? sorts[sort.replace(/^-/, '')] : null
  if (by) matches.sort((a, b) => {
    const [left, right] = [by(a), by(b)]
    const order = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right), 'zh-CN')
    return sort.startsWith('-') ? -order : order
  })
  const page = Math.min(Math.max(1, Number(list.get('page')) || 1), Math.max(1, Math.ceil(matches.length / clientPageSize)))
  return { items: matches.slice((page - 1) * clientPageSize, page * clientPageSize), total: matches.length, page, pageSize: clientPageSize }
}

/** Asks before unsaved changes are lost, whether the page is closed or another one is opened. */
export function useUnsavedWarning(dirty: boolean, question = '有未保存的修改，离开后会丢失。要离开吗？') {
  useEffect(() => {
    if (!dirty) return
    const close = (event: BeforeUnloadEvent) => { event.preventDefault() }
    const follow = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (!link || link.getAttribute('target') === '_blank' || event.metaKey || event.ctrlKey || event.shiftKey) return
      if (link.getAttribute('href')?.startsWith('#') || window.confirm(question)) return
      event.preventDefault(); event.stopPropagation()
    }
    window.addEventListener('beforeunload', close)
    document.addEventListener('click', follow, true)
    return () => { window.removeEventListener('beforeunload', close); document.removeEventListener('click', follow, true) }
  }, [dirty, question])
}

export type CardForm<T> = { value: T; edit: (patch: Partial<T>) => void; dirty: boolean; saving: boolean; notice: NoticeValue | null; reset: () => void; submit: () => Promise<void> }

/** The edits of one card on top of what is saved. A refresh brings in new saved values without discarding edits. */
export function useCardForm<T extends object>(saved: T, save: (value: T) => Promise<void>, savedText = '已保存'): CardForm<T> {
  const [edits, setEdits] = useState<Partial<T>>({})
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const value = { ...saved, ...edits }
  const dirty = JSON.stringify(value) !== JSON.stringify(saved)
  useUnsavedWarning(dirty && !saving)
  return {
    value, dirty, saving, notice,
    edit: (patch) => { setNotice(null); setEdits((current) => ({ ...current, ...patch })) },
    reset: () => { setEdits({}); setNotice(null) },
    submit: async () => {
      setSaving(true); setNotice(null)
      try { await save(value); setEdits({}); setNotice({ tone: 'success', text: savedText }) }
      catch (error) { if (!reauthenticateFor(error)) setNotice({ tone: 'error', text: messageOf(error, '没有保存，请稍后重试') }) }
      finally { setSaving(false) }
    },
  }
}

/** Opens an address after `act` succeeds, for forms that lead to what they created. */
export function useOpen() {
  const router = useRouter()
  return useCallback((href: string) => router.push(href), [router])
}

export function useCopied() {
  const [copied, setCopied] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = useCallback(async (value: string) => {
    try { await navigator.clipboard.writeText(value); setCopied(value) } catch { setCopied('') ; return false }
    clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(''), 1600)
    return true
  }, [])
  return { copied, copy }
}

