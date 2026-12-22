'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppWindow, ArrowLeft, BellRing, Check, CheckCircle2, ChevronRight, CircleOff, Copy, KeyRound, Plus, RefreshCw, RotateCcw, Save, Search, ShieldCheck, X } from 'lucide-react'
import type { Project, ProjectEvent } from './types'
import { useWorkspaceRefresh } from './workspace-data'
import { requestJson } from '@/lib/http-client'

type Mode = 'list' | 'new' | 'edit'
type Form = { code: string; name: string; webhookUrl: string; enabled: boolean }
type NoticeValue = { tone: 'success' | 'error'; text: string }
type Credentials = { token: string; signingSecret: string }

const emptyForm: Form = { code: '', name: '', webhookUrl: '', enabled: true }
const primaryButton = 'inline-flex items-center justify-center gap-2 rounded-xl bg-[#182238] px-4 py-2.5 text-xs font-medium text-white disabled:opacity-40'
const secondaryButton = 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40'
const dangerButton = 'inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-medium text-white disabled:opacity-40'

function formFor(project: Project): Form { return { code: project.code, name: project.name, webhookUrl: project.webhookUrl ?? '', enabled: project.enabled } }
function messageOf(error: unknown, fallback: string) { return error instanceof Error ? error.message : fallback }

export function Projects({ mode, projectId }: { mode: Mode; projectId?: string }) {
  const router = useRouter()
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [form, setForm] = useState<Form>(emptyForm)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState<NoticeValue | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await requestJson<{ projects: Project[] }>('/api/admin/projects', { cache: 'no-store' })
      const current = data.projects.find((item) => item.id === projectId)
      setProjects(data.projects); setNotice(null)
      if (current) setForm(formFor(current))
    } catch (error) { setNotice({ tone: 'error', text: messageOf(error, '项目读取失败') }) }
    finally { setLoading(false) }
  }, [projectId])
  useEffect(() => { void load() }, [load])
  useWorkspaceRefresh(load)

  const selected = projects?.find((item) => item.id === projectId) ?? null
  const baseline = selected ? formFor(selected) : emptyForm
  const dirty = JSON.stringify(form) !== JSON.stringify(baseline)
  const replaceProject = (project: Project) => setProjects((current) => current?.map((item) => item.id === project.id ? project : item) ?? null)

  const save = async () => {
    setSaving(true); setNotice(null)
    try {
      const { project } = await requestJson<{ project: Project }>(mode === 'new' ? '/api/admin/projects' : `/api/admin/projects/${encodeURIComponent(projectId || '')}`, { method: mode === 'new' ? 'POST' : 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(form) })
      if (mode === 'new') return router.replace(`/admin/projects/${project.id}`)
      replaceProject(project); setForm(formFor(project)); setNotice({ tone: 'success', text: '项目已保存' })
    } catch (error) { setNotice({ tone: 'error', text: messageOf(error, '项目保存失败') }) }
    finally { setSaving(false) }
  }

  if (mode === 'list') return <ProjectList projects={projects ?? []} query={query} setQuery={setQuery} loading={loading && !projects} notice={notice}/>
  // Only the first load shows a placeholder: replacing the editor on a refresh would discard credentials shown once.
  if (mode === 'edit' && !selected) return loading ? <div className="mx-auto h-[560px] max-w-4xl animate-pulse rounded-[24px] bg-white"/> : <Missing text={notice?.text ?? '项目不存在'}/>

  return <div className="mx-auto max-w-4xl">
    <Link href="/admin/projects" className="mb-5 inline-flex items-center gap-2 text-sm text-slate-500 hover:text-[#3157d5]"><ArrowLeft size={15}/>返回项目列表</Link>
    <form onSubmit={(event) => { event.preventDefault(); void save() }} className="rounded-[24px] bg-white p-6 shadow-[0_18px_55px_rgba(39,55,92,.06)] sm:p-8">
      <div className="flex items-start justify-between gap-4"><div className="min-w-0"><p className="text-xs text-slate-400">{mode === 'new' ? '新项目' : '项目设置'}</p><h2 className="mt-1 break-words text-2xl font-semibold">{selected?.name ?? '接入下游项目'}</h2></div>{dirty && <span className="shrink-0 rounded-md bg-amber-50 px-2 py-1 text-[10px] text-amber-700">未保存</span>}</div>
      <div className="mt-8 grid gap-5 sm:grid-cols-2">
        <Field label="项目编码" hint="随每个事件发送给项目；接入后修改需要项目同步调整"><input required className="access-input font-mono lowercase" value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toLowerCase() })} placeholder="example-app"/></Field>
        <Field label="项目名称" hint="用户兑换成功后会看到这个名称"><input required maxLength={80} className="access-input" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="示例应用"/></Field>
        <div className="sm:col-span-2"><Field label="通知地址（可选）" hint="必须是公网 HTTPS 地址，且不含查询参数。留空时不推送，由项目自行拉取事件。"><input className="access-input font-mono" inputMode="url" value={form.webhookUrl} onChange={(event) => setForm({ ...form, webhookUrl: event.target.value })} placeholder="https://app.example.com/webhooks/accesshub"/></Field></div>
      </div>
      <label className={`mt-5 flex items-center justify-between gap-4 rounded-xl border px-4 py-3 ${form.enabled ? 'border-[#b9c9ff] bg-[#f3f6ff]' : 'border-slate-200'}`}><span><strong className="block text-sm font-medium">启用项目</strong><span className="mt-1 block text-xs text-slate-400">停用后不再推送，项目也无法拉取；此项目的兑换码暂时不能兑换，未送达的事件在启用后继续投递。</span></span><input type="checkbox" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} className="size-4 shrink-0 accent-[#3157d5]"/></label>
      {notice && <div className="mt-5"><Notice value={notice}/></div>}
      <div className="mt-7 flex justify-end gap-2 border-t border-slate-100 pt-5">{dirty && <button type="button" onClick={() => setForm(baseline)} className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm text-slate-500"><RotateCcw size={14}/>重置</button>}<button disabled={!dirty || saving} className="inline-flex items-center gap-2 rounded-xl bg-[#182238] px-5 py-2.5 text-sm font-medium text-white disabled:opacity-40"><Save size={15}/>{saving ? '保存中…' : mode === 'new' ? '创建项目' : '保存项目'}</button></div>
    </form>
    {selected && <><ProjectCredentials key={`credentials-${selected.id}`} project={selected} onIssued={replaceProject}/><ProjectEvents key={`events-${selected.id}`} project={selected}/></>}
  </div>
}

function ProjectList({ projects, query, setQuery, loading, notice }: { projects: Project[]; query: string; setQuery: (value: string) => void; loading: boolean; notice: NoticeValue | null }) {
  const visible = projects.filter((item) => !query || `${item.code} ${item.name}`.toLowerCase().includes(query.toLowerCase()))
  return <section>
    <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-xs font-medium text-[#3157d5]">下游应用</p><h2 className="mt-1 text-2xl font-semibold">项目</h2><p className="mt-2 text-sm text-slate-500">用户兑换项目商品后，AccessHub 把购买事件交给对应项目，由项目开通服务。</p></div><Link href="/admin/projects/new" className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#3157d5] px-4 text-sm font-medium text-white"><Plus size={15}/>新增项目</Link></div>
    <div className="mb-4 grid grid-cols-3 gap-3"><Metric icon={<AppWindow size={15}/>} label="项目" value={projects.length}/><Metric icon={<CheckCircle2 size={15}/>} label="启用" value={projects.filter((item) => item.enabled).length}/><Metric icon={<KeyRound size={15}/>} label="已有凭据" value={projects.filter((item) => item.tokenPrefix).length}/></div>
    <label className="mb-4 flex h-11 items-center gap-2 rounded-xl bg-white px-3 text-slate-400 focus-within:ring-2 focus-within:ring-blue-100"><Search size={15}/><input value={query} onChange={(event) => setQuery(event.target.value)} className="w-full bg-transparent text-sm outline-none" placeholder="搜索项目名称或编码"/>{query && <button type="button" onClick={() => setQuery('')} className="shrink-0 text-xs hover:text-slate-600">清除</button>}</label>
    {notice && <div className="mb-4"><Notice value={notice}/></div>}
    {loading ? <div className="h-40 animate-pulse rounded-[20px] bg-white"/> : visible.length === 0 ? !notice && <div className="rounded-[20px] bg-white p-12 text-center"><AppWindow className="mx-auto text-slate-300"/><p className="mt-4 text-sm text-slate-400">{query ? '没有匹配的项目' : '还没有项目'}</p>{!query && <Link href="/admin/projects/new" className="mt-3 inline-flex text-xs font-medium text-[#3157d5]">接入第一个项目</Link>}</div> : <div className="grid gap-3 lg:grid-cols-2">{visible.map((item) => <Link key={item.id} href={`/admin/projects/${item.id}`} className="min-w-0 rounded-[18px] bg-white p-5 transition hover:-translate-y-0.5 hover:shadow-[0_14px_34px_rgba(39,55,92,.07)]">
      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="truncate font-medium">{item.name}</h3><code className="mt-1 block truncate text-[11px] text-[#3157d5]">{item.code}</code></div><span className={`shrink-0 rounded-md px-2 py-1 text-[10px] ${item.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{item.enabled ? '启用' : '停用'}</span></div>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500"><span className={`flex items-center gap-1 ${item.tokenPrefix ? '' : 'text-amber-600'}`}><KeyRound size={12}/>{item.tokenPrefix ? '已有凭据' : '没有凭据'}</span><span className="flex items-center gap-1"><BellRing size={12}/>{item.webhookUrl ? '已设通知地址' : '未设通知地址，仅拉取'}</span><ChevronRight size={14} className="ml-auto text-slate-300"/></div>
    </Link>)}</div>}
  </section>
}

function ProjectCredentials({ project, onIssued }: { project: Project; onIssued: (project: Project) => void }) {
  const [confirming, setConfirming] = useState(false)
  const [issuing, setIssuing] = useState(false)
  const [credentials, setCredentials] = useState<Credentials | null>(null)
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const issued = Boolean(project.tokenPrefix)

  const issue = async () => {
    setIssuing(true); setNotice(null)
    try {
      const result = await requestJson<Credentials & { project: Project }>(`/api/admin/projects/${encodeURIComponent(project.id)}/credentials`, { method: 'POST' })
      setCredentials({ token: result.token, signingSecret: result.signingSecret }); setConfirming(false); onIssued(result.project)
    } catch (error) {
      const message = messageOf(error, '生成项目凭据失败')
      if (message.includes('近期')) { window.location.assign(`/reauthenticate?next=${encodeURIComponent(`/admin/projects/${project.id}`)}`); return }
      setNotice({ tone: 'error', text: message })
    } finally { setIssuing(false) }
  }

  return <section className="mt-5 rounded-[24px] bg-white p-6 shadow-[0_18px_55px_rgba(39,55,92,.06)] sm:p-8" aria-labelledby="project-credentials-title">
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1"><h3 id="project-credentials-title" className="font-semibold">凭据</h3><p className="mt-1 text-xs leading-5 text-slate-400">API Token 用于拉取事件，签名密钥用于验证推送来自 AccessHub。需要近期 Passkey 或 MFA 验证。</p><p className="mt-2 text-xs text-slate-600">{issued ? <>当前 Token：<code>{project.tokenPrefix}</code></> : '还没有凭据，项目暂时无法接收事件。'}</p></div>
      {!confirming && <button type="button" disabled={issuing} onClick={() => { setNotice(null); if (issued) setConfirming(true); else void issue() }} className={`${issued ? secondaryButton : primaryButton} shrink-0`}>{issued ? <RefreshCw size={13}/> : <KeyRound size={13}/>}{issuing ? '生成中…' : issued ? '更换凭据' : '生成凭据'}</button>}
    </div>
    {confirming && <div className="mt-4 flex flex-col gap-3 rounded-xl border border-rose-100 bg-rose-50/70 p-4 sm:flex-row sm:items-center"><p className="flex-1 text-xs leading-5 text-rose-700">更换后，旧 Token 和旧签名密钥会同时立即失效。项目换上新凭据前，拉取会被拒绝，推送也无法通过验签。此操作不能恢复。</p><div className="flex shrink-0 gap-2"><button type="button" disabled={issuing} onClick={() => setConfirming(false)} className={secondaryButton}>取消</button><button type="button" disabled={issuing} onClick={() => void issue()} className={dangerButton}>{issuing ? '更换中…' : '确认更换'}</button></div></div>}
    {credentials && <div role="status" className="mt-4 rounded-[20px] border border-emerald-200 bg-emerald-50 p-4 sm:p-5"><div className="flex items-start justify-between gap-4"><div><div className="flex items-center gap-2 text-emerald-800"><ShieldCheck size={17}/><h4 className="text-sm font-semibold">请立即保存这两项凭据</h4></div><p className="mt-2 text-xs leading-5 text-emerald-700">完整内容只显示这一次。关闭后无法再次查看，只能重新更换。</p></div><button type="button" onClick={() => setCredentials(null)} aria-label="关闭凭据提示" className="rounded-lg p-2 text-emerald-700 hover:bg-emerald-100"><X size={15}/></button></div><SecretValue label="API Token" value={credentials.token}/><SecretValue label="签名密钥" value={credentials.signingSecret}/></div>}
    {notice && <div className="mt-4"><Notice value={notice}/></div>}
  </section>
}

function SecretValue({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copy = async () => { try { await navigator.clipboard.writeText(value); setState('copied') } catch { setState('failed') } }
  return <div className="mt-3 rounded-xl bg-white p-3"><p className="text-[11px] font-medium text-slate-500">{label}</p><div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center"><code className="min-w-0 flex-1 break-all text-xs text-slate-700" translate="no">{value}</code><button type="button" onClick={() => void copy()} aria-label={`复制${label}`} className={`${secondaryButton} shrink-0`}>{state === 'copied' ? <Check size={13}/> : <Copy size={13}/>}{state === 'copied' ? '已复制' : '复制'}</button></div>{state === 'failed' && <p className="mt-2 text-xs text-rose-600">复制失败，请手动选择内容。</p>}</div>
}

function ProjectEvents({ project }: { project: Project }) {
  const [events, setEvents] = useState<ProjectEvent[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [revoking, setRevoking] = useState<ProjectEvent | null>(null)
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const eventsUrl = `/api/admin/projects/${encodeURIComponent(project.id)}/events`

  const load = useCallback(async () => {
    setLoading(true)
    try { setEvents((await requestJson<{ events: ProjectEvent[] }>(eventsUrl, { cache: 'no-store' })).events) }
    catch (error) { setNotice({ tone: 'error', text: messageOf(error, '事件读取失败') }) }
    finally { setLoading(false) }
  }, [eventsUrl])
  useEffect(() => { void load() }, [load])
  useWorkspaceRefresh(load)

  const blocker = pushBlocker(project)
  const revokedGrants = new Set(events?.filter((item) => item.type === 'purchase.revoked').map((item) => item.grantId))
  const act = async (event: ProjectEvent, action: 'retry' | 'revoke') => {
    setBusyId(event.id); setNotice(null)
    try {
      const { delivered } = await requestJson<{ delivered: boolean }>(`${eventsUrl}/${encodeURIComponent(event.id)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) })
      const outcome = delivered ? '项目已收到。' : blocker || '项目尚未确认收到，系统会自动重试。'
      setNotice({ tone: delivered || action === 'revoke' ? 'success' : 'error', text: `${action === 'revoke' ? '撤销事件已记录。' : ''}${outcome}` })
    } catch (error) {
      const message = messageOf(error, action === 'revoke' ? '撤销失败' : '重新投递失败')
      if (message.includes('近期')) { window.location.assign(`/reauthenticate?next=${encodeURIComponent(`/admin/projects/${project.id}`)}`); return }
      setNotice({ tone: 'error', text: message })
    }
    finally { setRevoking(null); setBusyId(''); await load() }
  }

  return <section className="mt-5 rounded-[24px] bg-white p-6 shadow-[0_18px_55px_rgba(39,55,92,.06)] sm:p-8" aria-labelledby="project-events-title">
    <div className="flex items-start justify-between gap-4"><div><h3 id="project-events-title" className="font-semibold">最近事件</h3><p className="mt-1 text-xs leading-5 text-slate-400">最多显示最近 100 条。{blocker}</p></div><button type="button" disabled={loading} onClick={() => { setNotice(null); void load() }} className={`${secondaryButton} shrink-0`}><RefreshCw size={13} className={loading ? 'animate-spin' : ''}/>刷新</button></div>
    {notice && <div className="mt-4" role="status"><Notice value={notice}/></div>}
    {!events ? loading && <div className="mt-5 h-32 animate-pulse rounded-xl bg-slate-50"/> : events.length === 0 ? <p className="mt-5 rounded-xl border border-dashed border-slate-200 px-4 py-9 text-center text-xs text-slate-400">还没有事件。用户兑换此项目的商品后会显示在这里。</p> : <div className="mt-5 overflow-x-auto"><table className="w-full min-w-[820px] text-left text-xs">
      <thead><tr className="border-b border-slate-100 text-[11px] text-slate-400">{['序号', '类型', '商品', '月数', '投递状态', '尝试', '最近错误', '时间'].map((label) => <th key={label} className="whitespace-nowrap px-3 py-3 font-medium first:pl-0">{label}</th>)}<th className="py-3 pl-3 text-right font-medium">操作</th></tr></thead>
      <tbody>{events.map((event) => {
        const status = deliveryStatuses[event.deliveryStatus]
        const revoked = revokedGrants.has(event.grantId)
        return <tr key={event.id} className="border-b border-slate-50 align-top last:border-0">
          <td className="py-3.5 pr-3 font-mono tabular-nums text-slate-500">{event.sequence}</td>
          <td className="whitespace-nowrap px-3 py-3.5 text-slate-700">{event.type === 'purchase.completed' ? '购买完成' : '权益撤销'}{event.type === 'purchase.completed' && revoked && <span className="mt-1 block text-[10px] text-slate-400">已撤销</span>}</td>
          <td className="max-w-44 break-all px-3 py-3.5 font-mono text-[11px] text-slate-600">{event.data.product}</td>
          <td className="px-3 py-3.5 tabular-nums text-slate-600">{event.data.months}</td>
          <td className="px-3 py-3.5"><span className={`whitespace-nowrap rounded-md px-2 py-1 text-[10px] ${status.className}`}>{status.label}</span></td>
          <td className="px-3 py-3.5 tabular-nums text-slate-500">{event.deliveryAttempts}</td>
          <td className="max-w-52 break-words px-3 py-3.5 text-rose-600">{event.lastError || <span className="text-slate-300">—</span>}</td>
          <td className="whitespace-nowrap px-3 py-3.5 text-slate-400">{formatDate(event.createdAt)}</td>
          <td className="whitespace-nowrap py-2 pl-3 text-right"><button type="button" disabled={Boolean(busyId || blocker) || event.deliveryStatus === 'delivering'} onClick={() => void act(event, 'retry')} className="rounded-lg px-2 py-1.5 font-medium text-[#3157d5] hover:bg-blue-50 disabled:opacity-40">{busyId === event.id && !revoking ? '投递中…' : '重新投递'}</button>{event.type === 'purchase.completed' && !revoked && <button type="button" disabled={Boolean(busyId)} onClick={() => setRevoking(event)} className="rounded-lg px-2 py-1.5 font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-40">撤销权益</button>}</td>
        </tr>
      })}</tbody>
    </table></div>}
    {revoking && <RevokeDialog project={project} event={revoking} pending={busyId === revoking.id} onCancel={() => setRevoking(null)} onConfirm={() => void act(revoking, 'revoke')}/>}
  </section>
}

function RevokeDialog({ project, event, pending, onCancel, onConfirm }: { project: Project; event: ProjectEvent; pending: boolean; onCancel: () => void; onConfirm: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} aria-labelledby="revoke-title" onCancel={(cancel) => { cancel.preventDefault(); if (!pending) onCancel() }} className="m-auto w-[calc(100%-2.5rem)] max-w-md rounded-[22px] bg-white p-6 text-[#172033] shadow-[0_22px_60px_rgba(24,34,56,.2)] backdrop:bg-slate-900/40">
    <h4 id="revoke-title" className="text-lg font-semibold">撤销这份权益？</h4>
    <p className="mt-2 break-all font-mono text-xs text-slate-500">#{event.sequence} · {event.data.product} · {event.data.months} 个月</p>
    <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-6 text-slate-600"><li>「{project.name}」会收到通知，收回这次购买开通的权益。</li><li>撤销后不能恢复。</li><li>不会退款；需要退款请在支付渠道另行处理。</li></ul>
    <div className="mt-6 flex justify-end gap-2"><button type="button" autoFocus disabled={pending} onClick={onCancel} className={secondaryButton}>取消</button><button type="button" disabled={pending} onClick={onConfirm} className={dangerButton}>{pending ? '撤销中…' : '确认撤销'}</button></div>
  </dialog>
}

const deliveryStatuses: Record<ProjectEvent['deliveryStatus'], { label: string; className: string }> = {
  pending: { label: '待投递', className: 'bg-amber-50 text-amber-700' },
  delivering: { label: '投递中', className: 'bg-blue-50 text-blue-700' },
  delivered: { label: '已送达', className: 'bg-emerald-50 text-emerald-700' },
  failed: { label: '投递失败', className: 'bg-rose-50 text-rose-600' },
  pull_only: { label: '仅供拉取', className: 'bg-slate-100 text-slate-500' },
}

/** Why AccessHub cannot push to this project now, or an empty string when it can. */
function pushBlocker(project: Project) {
  if (!project.enabled) return '项目已停用，启用后才能投递或拉取。'
  if (!project.webhookUrl) return '项目没有通知地址，事件由项目自行拉取。'
  if (!project.tokenPrefix) return '项目还没有凭据，生成后才能投递。'
  return ''
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) { return <label className="block"><span className="mb-2 block text-xs font-medium text-slate-500">{label}</span>{children}{hint && <span className="mt-1.5 block text-[10px] leading-4 text-slate-400">{hint}</span>}</label> }
function Notice({ value }: { value: NoticeValue }) { return <p className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs ${value.tone === 'success' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'}`}>{value.tone === 'success' ? <CheckCircle2 size={14} className="shrink-0"/> : <CircleOff size={14} className="shrink-0"/>} {value.text}</p> }
function Metric({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) { return <div className="rounded-xl bg-white px-4 py-3"><div className="flex items-center gap-2 text-slate-400">{icon}<span className="text-[10px]">{label}</span></div><p className="mt-2 font-mono text-lg font-semibold">{value}</p></div> }
function Missing({ text }: { text: string }) { return <div className="mx-auto max-w-2xl rounded-[22px] bg-white p-10 text-center"><CircleOff className="mx-auto text-slate-300"/><p className="mt-4 text-sm text-slate-500">{text}</p><Link href="/admin/projects" className="mt-4 inline-flex text-sm font-medium text-[#3157d5]">返回项目列表</Link></div> }
function formatDate(value: string) { return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) }
