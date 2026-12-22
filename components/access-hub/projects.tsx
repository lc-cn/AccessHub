'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import { AppWindow, BellRing, Check, CheckCircle2, ChevronRight, Copy, KeyRound, Plus, RefreshCw, ShieldCheck, X } from 'lucide-react'
import type { Project, ProjectEvent } from './types'
import { BackLink, EditorActions, Empty, Field, FormSkeleton, ListSkeleton, ListToolbar, LoadError, Metric, NoMatches, Notice, Toggle } from './ui'
import type { NoticeValue } from './ui'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useWorkspaceRefresh } from './workspace-data'
import { requestJson } from '@/lib/http-client'

type Mode = 'list' | 'new' | 'edit'
type Form = { code: string; name: string; webhookUrl: string; enabled: boolean }
type Credentials = { token: string; signingSecret: string }

const emptyForm: Form = { code: '', name: '', webhookUrl: '', enabled: true }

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

  if (mode === 'list') return <ProjectList projects={projects} query={query} setQuery={setQuery} loading={loading} error={notice?.text ?? ''} onRetry={() => void load()}/>
  // Only the first load shows a placeholder: replacing the editor on a refresh would discard credentials shown once.
  if (mode === 'edit' && !selected) return loading ? <FormSkeleton/> : notice ? <LoadError message={notice.text} onRetry={() => void load()}/> : <Empty title="项目不存在" detail="它可能已被删除。" action={<Link href="/admin/projects" className="btn btn-secondary">返回项目列表</Link>}/>

  return <div className="mx-auto max-w-4xl">
    <BackLink href="/admin/projects">返回项目列表</BackLink>
    <form onSubmit={(event) => { event.preventDefault(); void save() }} className="soft-card p-6 sm:p-8">
      <div className="flex items-start justify-between gap-4"><div className="min-w-0"><p className="text-xs text-muted-foreground">{mode === 'new' ? '新项目' : '项目设置'}</p><h2 className="mt-1 break-words text-2xl font-semibold">{selected?.name ?? '接入下游项目'}</h2></div></div>
      <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Field label="项目编码" hint="随每个事件发送给项目；接入后修改需要项目同步调整"><input required className="access-input font-mono lowercase" value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toLowerCase() })} placeholder="example-app"/></Field>
        <Field label="项目名称" hint="用户兑换成功后会看到这个名称"><input required maxLength={80} className="access-input" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="示例应用"/></Field>
        <div className="sm:col-span-2"><Field label="通知地址（可选）" hint="必须是公网 HTTPS 地址，且不含查询参数。留空时不推送，由项目自行拉取事件。"><input className="access-input font-mono" inputMode="url" value={form.webhookUrl} onChange={(event) => setForm({ ...form, webhookUrl: event.target.value })} placeholder="https://app.example.com/webhooks/accesshub"/></Field></div>
      </div>
      <Toggle checked={form.enabled} onChange={(enabled) => setForm({ ...form, enabled })} title="启用项目" detail="停用后不再推送，项目也无法拉取；此项目的兑换码暂时不能兑换，未送达的事件在启用后继续投递。"/>
      {notice && <div className="mt-5"><Notice value={notice}/></div>}
      <EditorActions dirty={dirty} saving={saving} onReset={() => setForm(baseline)} label={mode === 'new' ? '创建项目' : '保存项目'}/>
    </form>
    {selected && <><ProjectCredentials key={`credentials-${selected.id}`} project={selected} onIssued={replaceProject}/><ProjectEvents key={`events-${selected.id}`} project={selected}/></>}
  </div>
}

function ProjectList({ projects, query, setQuery, loading, error, onRetry }: { projects: Project[] | null; query: string; setQuery: (value: string) => void; loading: boolean; error: string; onRetry: () => void }) {
  const all = projects ?? []
  const visible = all.filter((item) => !query || `${item.code} ${item.name}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <section>
    <div className="mb-4 grid grid-cols-3 gap-3"><Metric icon={<AppWindow size={15}/>} label="项目" value={all.length}/><Metric icon={<CheckCircle2 size={15}/>} label="启用" value={all.filter((item) => item.enabled).length}/><Metric icon={<KeyRound size={15}/>} label="有凭据" value={all.filter((item) => item.tokenPrefix).length}/></div>
    <ListToolbar query={query} setQuery={setQuery} placeholder="搜索项目名称或编码"><Link href="/admin/projects/new" className="btn btn-primary"><Plus size={16} aria-hidden/>新增项目</Link></ListToolbar>
    {error && projects && <div className="mb-4"><Notice value={{ tone: 'error', text: error }}/></div>}
    {!projects ? loading ? <ListSkeleton/> : <LoadError message={error} onRetry={onRetry}/> : !all.length ? <Empty title="还没有项目" detail="接入下游项目后，用户兑换项目商品时，AccessHub 会把购买事件交给对应项目。"/> : !visible.length ? <NoMatches query={query} onClear={() => setQuery('')}/> : <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">{visible.map((item) => <Link key={item.id} href={`/admin/projects/${item.id}`} className="min-w-0 soft-card p-5 transition hover:border-tone">
      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="truncate font-medium">{item.name}</h3><code className="mt-1 block truncate text-2xs text-primary">{item.code}</code></div><span className={`shrink-0 rounded-md px-2 py-1 text-2xs ${item.enabled ? 'bg-success-soft text-success' : 'bg-muted text-muted-foreground'}`}>{item.enabled ? '启用' : '停用'}</span></div>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground"><span className={`flex items-center gap-1 ${item.tokenPrefix ? '' : 'text-warning'}`}><KeyRound size={12}/>{item.tokenPrefix ? '已有凭据' : '没有凭据'}</span><span className="flex items-center gap-1"><BellRing size={12}/>{item.webhookUrl ? '已设通知地址' : '未设通知地址，仅拉取'}</span><ChevronRight size={14} className="ml-auto text-muted-foreground"/></div>
    </Link>)}</div>}
  </section>
}

function ProjectCredentials({ project, onIssued }: { project: Project; onIssued: (project: Project) => void }) {
  const [issuing, setIssuing] = useState(false)
  const [credentials, setCredentials] = useState<Credentials | null>(null)
  const [notice, setNotice] = useState<NoticeValue | null>(null)
  const issued = Boolean(project.tokenPrefix)

  const requestCredentials = async () => {
    setNotice(null)
    try {
      const result = await requestJson<Credentials & { project: Project }>(`/api/admin/projects/${encodeURIComponent(project.id)}/credentials`, { method: 'POST' })
      setCredentials({ token: result.token, signingSecret: result.signingSecret }); onIssued(result.project)
    } catch (error) {
      if (reauthenticateFor(project, error)) return
      throw new Error(messageOf(error, '生成项目凭据失败'))
    }
  }
  const issueFirst = async () => {
    setIssuing(true)
    try { await requestCredentials() }
    catch (error) { setNotice({ tone: 'error', text: messageOf(error, '生成项目凭据失败') }) }
    finally { setIssuing(false) }
  }

  return <section className="mt-5 soft-card p-6 sm:p-8" aria-labelledby="project-credentials-title">
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1"><h3 id="project-credentials-title" className="font-semibold">凭据</h3><p className="mt-1 text-xs leading-5 text-muted-foreground">API Token 用于拉取事件，签名密钥用于验证推送来自 AccessHub。需要近期 Passkey 或 MFA 验证。</p><p className="mt-2 text-xs text-foreground/80">{issued ? <>当前 Token：<code>{project.tokenPrefix}</code></> : '还没有凭据，项目暂时无法接收事件。'}</p></div>
      {issued
        ? <ConfirmDialog title={`更换「${project.name}」的凭据`} description="旧 Token 和旧签名密钥会同时立即失效。项目换上新凭据前，拉取会被拒绝，推送也无法通过验签。此操作不能恢复。" confirmLabel="更换凭据" pendingLabel="正在更换…" onConfirm={requestCredentials} trigger={<button type="button" className="btn btn-secondary shrink-0"><RefreshCw size={15} aria-hidden/>更换凭据</button>}/>
        : <button type="button" disabled={issuing} onClick={() => void issueFirst()} className="btn btn-primary shrink-0"><KeyRound size={15} aria-hidden/>{issuing ? '正在生成…' : '生成凭据'}</button>}
    </div>
    {credentials && <div role="status" className="mt-4 rounded-2xl border border-success/30 bg-success-soft p-4 sm:p-5"><div className="flex items-start justify-between gap-4"><div><div className="flex items-center gap-2 text-success"><ShieldCheck size={17}/><h4 className="text-sm font-semibold">请立即保存这两项凭据</h4></div><p className="mt-2 text-xs leading-5 text-success">完整内容只显示这一次。关闭后无法再次查看，只能重新更换。</p></div><button type="button" onClick={() => setCredentials(null)} aria-label="关闭凭据提示" className="btn btn-ghost btn-icon shrink-0"><X size={16} aria-hidden/></button></div><SecretValue label="API Token" value={credentials.token}/><SecretValue label="签名密钥" value={credentials.signingSecret}/></div>}
    {notice && <div className="mt-4"><Notice value={notice}/></div>}
  </section>
}

function SecretValue({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copy = async () => { try { await navigator.clipboard.writeText(value); setState('copied') } catch { setState('failed') } }
  return <div className="mt-3 rounded-xl bg-card p-3"><p className="text-2xs font-medium text-muted-foreground">{label}</p><div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center"><code className="min-w-0 flex-1 break-all text-xs text-foreground" translate="no">{value}</code><button type="button" onClick={() => void copy()} aria-label={`复制${label}`} className="btn btn-secondary shrink-0">{state === 'copied' ? <Check size={13}/> : <Copy size={13}/>}{state === 'copied' ? '已复制' : '复制'}</button></div>{state === 'failed' && <p className="mt-2 text-xs text-danger">复制失败，请手动选择内容。</p>}</div>
}

function ProjectEvents({ project }: { project: Project }) {
  const [events, setEvents] = useState<ProjectEvent[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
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
      if (reauthenticateFor(project, error)) return
      throw new Error(messageOf(error, action === 'revoke' ? '撤销失败' : '重新投递失败'))
    } finally { setBusyId('') }
    await load()
  }
  const retry = async (event: ProjectEvent) => {
    try { await act(event, 'retry') }
    catch (error) { setNotice({ tone: 'error', text: messageOf(error, '重新投递失败') }); await load() }
  }

  return <section className="mt-5 soft-card p-6 sm:p-8" aria-labelledby="project-events-title">
    <div className="flex items-start justify-between gap-4"><div><h3 id="project-events-title" className="font-semibold">最近事件</h3><p className="mt-1 text-xs leading-5 text-muted-foreground">最多显示最近 100 条。{blocker}</p></div><button type="button" disabled={loading} onClick={() => { setNotice(null); void load() }} className="btn btn-secondary shrink-0"><RefreshCw size={15} aria-hidden className={loading ? 'animate-spin' : ''}/>刷新</button></div>
    {notice && <div className="mt-4" role="status"><Notice value={notice}/></div>}
    {!events ? loading && <div className="mt-5 h-32 animate-pulse rounded-xl bg-muted/60"/> : events.length === 0 ? <p className="mt-5 rounded-xl border border-dashed border-border px-4 py-9 text-center text-xs text-muted-foreground">还没有事件。用户兑换此项目的商品后会显示在这里。</p> : <div className="mt-5"><table className="stack-table w-full text-left text-xs">
      <thead><tr className="border-b border-border text-2xs text-muted-foreground">{['事件', '商品', '投递状态', '时间'].map((label) => <th key={label} className="whitespace-nowrap px-3 py-3 font-medium first:pl-0">{label}</th>)}<th className="py-3 pl-3 text-right font-medium">操作</th></tr></thead>
      <tbody>{events.map((event) => {
        const status = deliveryStatuses[event.deliveryStatus]
        const revoked = revokedGrants.has(event.grantId)
        return <tr key={event.id} className="border-b border-border align-top last:border-0">
          <td className="max-md:px-0 font-medium text-foreground lg:whitespace-nowrap md:py-3.5 md:pr-3"><span className="mr-2 font-mono font-normal tabular-nums text-muted-foreground">#{event.sequence}</span><span className="whitespace-nowrap">{event.type === 'purchase.completed' ? '购买完成' : '权益撤销'}</span>{event.type === 'purchase.completed' && revoked && <span className="ml-2 text-2xs font-normal text-muted-foreground">已撤销</span>}</td>
          <td data-label="商品" className="max-md:px-0 break-all text-foreground/80 md:px-3 md:py-3.5"><span><span className="font-mono text-2xs">{event.data.product}</span> · {event.data.months} 个月</span></td>
          <td data-label="投递状态" className="max-md:px-0 md:px-3 md:py-3.5"><span className="min-w-0"><span className={`inline-block whitespace-nowrap rounded-md px-2 py-1 text-2xs ${status.className}`}>{status.label}</span>{event.deliveryAttempts > 0 && <span className="ml-2 whitespace-nowrap tabular-nums text-muted-foreground">尝试 {event.deliveryAttempts} 次</span>}{event.lastError && <span className="mt-1 block break-words text-danger">{event.lastError}</span>}</span></td>
          <td data-label="时间" className="max-md:px-0 text-muted-foreground md:px-3 md:py-3.5 lg:whitespace-nowrap">{formatDate(event.createdAt)}</td>
          <td className="max-md:px-0 md:py-2 md:pl-3 md:text-right"><span className="inline-flex flex-wrap gap-2 md:justify-end"><button type="button" disabled={Boolean(busyId || blocker) || event.deliveryStatus === 'delivering'} onClick={() => void retry(event)} className="btn btn-secondary min-h-8 px-3 text-xs">{busyId === event.id ? '正在处理…' : '重新投递'}</button>{event.type === 'purchase.completed' && !revoked && <ConfirmDialog title="撤销这份权益" description={<><span className="block break-all font-mono text-xs">#{event.sequence} · {event.data.product} · {event.data.months} 个月</span><span className="mt-2 block">「{project.name}」会收到通知，收回这次购买开通的权益。撤销后不能恢复，也不会退款；需要退款请在支付渠道另行处理。</span></>} confirmLabel="撤销权益" pendingLabel="正在撤销…" onConfirm={() => act(event, 'revoke')} trigger={<button type="button" disabled={Boolean(busyId)} className="btn btn-danger-quiet min-h-8 px-3 text-xs">撤销权益</button>}/>}</span></td>
        </tr>
      })}</tbody>
    </table></div>}
  </section>
}

/** 需要近期验证时转到验证页；返回 true 表示页面正在离开。 */
function reauthenticateFor(project: Project, error: unknown) {
  if (!messageOf(error, '').includes('近期')) return false
  window.location.assign(`/reauthenticate?next=${encodeURIComponent(`/admin/projects/${project.id}`)}`)
  return true
}

const deliveryStatuses: Record<ProjectEvent['deliveryStatus'], { label: string; className: string }> = {
  pending: { label: '待投递', className: 'bg-warning-soft text-warning' },
  delivering: { label: '投递中', className: 'bg-aqua-soft text-aqua' },
  delivered: { label: '已送达', className: 'bg-success-soft text-success' },
  failed: { label: '投递失败', className: 'bg-danger-soft text-danger' },
  pull_only: { label: '仅供拉取', className: 'bg-muted text-muted-foreground' },
}

/** Why AccessHub cannot push to this project now, or an empty string when it can. */
function pushBlocker(project: Project) {
  if (!project.enabled) return '项目已停用，启用后才能投递或拉取。'
  if (!project.webhookUrl) return '项目没有通知地址，事件由项目自行拉取。'
  if (!project.tokenPrefix) return '项目还没有凭据，生成后才能投递。'
  return ''
}

function formatDate(value: string) { return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) }
