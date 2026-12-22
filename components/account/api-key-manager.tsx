'use client'

import { useMemo, useState } from 'react'
import { Check, Copy, KeyRound, Plus, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react'
import { requestJson } from '@/lib/http-client'
import { EmptyState, Feedback, Panel, Status, dangerButton, formatDate, primaryButton, secondaryButton } from './ui'

export type ApiKeyItem = { id: string; name: string; kind: 'default' | 'custom'; prefix: string; expiresAt: Date | string | null; lastUsedAt: Date | string | null; revokedAt: Date | string | null; createdAt: Date | string }
type CreatedResponse = { apiKey: ApiKeyItem; token: string }
const API_KEYS_REAUTHENTICATION_URL = '/reauthenticate?next=%2Fapi-keys'

export function ApiKeyManager({ initialKeys }: { initialKeys: ApiKeyItem[] }) {
  const [keys, setKeys] = useState(initialKeys)
  const [name, setName] = useState('')
  const [expiresInDays, setExpiresInDays] = useState('90')
  const [pending, setPending] = useState('')
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null)
  const [revealed, setRevealed] = useState<{ token: string; name: string; copied: boolean } | null>(null)
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null)
  const [confirmRotate, setConfirmRotate] = useState(false)
  const activeKeys = useMemo(() => keys.filter((item) => !item.revokedAt && (!item.expiresAt || new Date(item.expiresAt) > new Date())), [keys])

  const create = async (event: React.FormEvent) => {
    event.preventDefault(); setPending('create'); setFeedback(null)
    try {
      const result = await requestJson<CreatedResponse>('/api/account/api-keys', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, expiresInDays: Number(expiresInDays) }) })
      setKeys((current) => [result.apiKey, ...current]); setRevealed({ token: result.token, name: result.apiKey.name, copied: false }); setName('')
    } catch (error) { const message = error instanceof Error ? error.message : '创建 API Key 失败，请稍后重试。'; if (message.includes('近期')) { window.location.assign(API_KEYS_REAUTHENTICATION_URL); return }; setFeedback({ tone: 'error', text: message }) }
    finally { setPending('') }
  }
  const copy = async () => {
    if (!revealed) return
    try { await navigator.clipboard.writeText(revealed.token); setRevealed({ ...revealed, copied: true }) }
    catch { setFeedback({ tone: 'error', text: '复制失败，请手动选择 Key。' }) }
  }
  const revoke = async (id: string) => {
    setPending(`revoke:${id}`); setFeedback(null)
    try {
      const result = await requestJson<{ revokedAt: string }>(`/api/account/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' })
      setKeys((current) => current.map((item) => item.id === id ? { ...item, revokedAt: result.revokedAt } : item)); setConfirmRevoke(null); setFeedback({ tone: 'success', text: 'API Key 已撤销，后续请求将立即被拒绝。' })
    } catch (error) { const message = error instanceof Error ? error.message : '撤销 API Key 失败，请稍后重试。'; if (message.includes('近期')) { window.location.assign(API_KEYS_REAUTHENTICATION_URL); return }; setFeedback({ tone: 'error', text: message }) }
    finally { setPending('') }
  }
  const rotateDefault = async () => {
    setPending('rotate'); setFeedback(null)
    try {
      const result = await requestJson<CreatedResponse>('/api/account/api-keys/default', { method: 'POST' })
      setKeys((current) => [result.apiKey, ...current.map((item) => item.kind === 'default' && !item.revokedAt ? { ...item, revokedAt: result.apiKey.createdAt } : item)]); setRevealed({ token: result.token, name: result.apiKey.name, copied: false }); setConfirmRotate(false); setFeedback({ tone: 'success', text: '默认 API Key 已更换，旧 Key 已立即失效。' })
    } catch (error) { const message = error instanceof Error ? error.message : '更换默认 API Key 失败，请稍后重试。'; if (message.includes('近期')) { window.location.assign(API_KEYS_REAUTHENTICATION_URL); return }; setFeedback({ tone: 'error', text: message }) }
    finally { setPending('') }
  }
  return <div className="space-y-6">
    {revealed && <section role="status" className="rounded-2xl border border-success/30 bg-success-soft p-5 sm:p-6"><div className="flex items-start justify-between gap-4"><div><div className="flex items-center gap-2 text-success"><ShieldCheck size={17}/><h3 className="font-semibold">保存 {revealed.name} 的 API Key</h3></div><p className="mt-2 text-xs leading-5 text-success">这是唯一一次显示完整 Key。关闭后无法再次查看，只能创建新 Key。</p></div><button type="button" onClick={() => setRevealed(null)} aria-label="关闭 API Key 提示" className="rounded-lg p-2 text-success hover:bg-success-soft"><X size={15}/></button></div><div className="mt-4 flex flex-col gap-2 rounded-xl bg-card p-3 sm:flex-row sm:items-center"><code className="min-w-0 flex-1 break-all text-xs text-foreground" translate="no">{revealed.token}</code><button type="button" onClick={() => void copy()} className={secondaryButton}>{revealed.copied ? <Check size={14}/> : <Copy size={14}/>} {revealed.copied ? '已复制' : '复制 Key'}</button></div></section>}
    {feedback && <Feedback tone={feedback.tone}>{feedback.text}</Feedback>}
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
      <Panel title="创建 API Key" description="建议为每个应用或部署环境创建独立 Key，便于单独撤销。">
        <form onSubmit={(event) => void create(event)} className="space-y-5">
          <label className="block"><span className="mb-2 block text-xs font-medium text-foreground/80">名称</span><input name="name" required maxLength={64} autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} className="access-input" placeholder="例如：生产服务器…"/></label>
          <label className="block"><span className="mb-2 block text-xs font-medium text-foreground/80">有效期</span><select name="expiresInDays" value={expiresInDays} onChange={(event) => setExpiresInDays(event.target.value)} className="access-input"><option value="30">30 天</option><option value="90">90 天</option><option value="365">1 年</option><option value="-1">永不过期</option></select></label>
          <div className="rounded-xl border border-primary/40 bg-primary-soft px-4 py-3 text-2xs leading-5 text-aqua">API Key 只用于识别调用者。可调用的服务由账号当前订阅计划和权限统一决定。</div>
          <button disabled={pending === 'create' || !name.trim()} className={`${primaryButton} w-full`}><Plus size={14}/>{pending === 'create' ? '创建中…' : '创建 API Key'}</button>
          <p className="text-2xs leading-5 text-muted-foreground">创建凭据属于敏感操作，需要最近 15 分钟内完成登录。</p>
        </form>
      </Panel>
      <Panel title="现有 API Keys" description={`${activeKeys.length} 个有效凭据。自定义 Key 仅在创建时显示；默认 Key 由 Test Console 安全使用。`}>
        {keys.length === 0 ? <EmptyState><KeyRound size={20} className="mx-auto mb-3"/>还没有 API Key</EmptyState> : <div className="divide-y divide-border">{keys.map((item) => { const revoked = Boolean(item.revokedAt); const expired = !revoked && item.expiresAt && new Date(item.expiresAt) <= new Date(); return <article key={item.id} className="py-4 first:pt-0 last:pb-0"><div className="flex items-start gap-3"><span className={`grid size-10 shrink-0 place-items-center rounded-xl ${revoked || expired ? 'bg-muted text-muted-foreground' : 'bg-primary-soft text-primary-soft-foreground'}`}><KeyRound size={17}/></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h4 className="truncate text-sm font-medium text-foreground">{item.name}</h4>{item.kind === 'default' && <Status tone="blue">系统默认</Status>}<Status tone={revoked || expired ? 'slate' : 'green'}>{revoked ? '已撤销' : expired ? '已过期' : '有效'}</Status></div><code className="mt-1.5 block text-2xs text-muted-foreground" translate="no">{item.prefix}</code><p className="mt-2 text-2xs leading-5 text-muted-foreground">{item.expiresAt ? `${formatDate(item.expiresAt)} 到期` : '永不过期'} · 权限跟随当前账号权益</p><p className="text-2xs text-muted-foreground">{item.lastUsedAt ? `最近使用 ${formatDate(item.lastUsedAt, true)}` : item.kind === 'default' ? '由 Test Console 自动使用' : `创建于 ${formatDate(item.createdAt, true)} · 尚未使用`}</p></div>{item.kind === 'custom' && !revoked && !expired && <button type="button" onClick={() => setConfirmRevoke(item.id)} className="rounded-lg p-2 text-muted-foreground transition hover:bg-danger-soft hover:text-danger" aria-label={`撤销 ${item.name}`}><Trash2 size={15}/></button>}{item.kind === 'default' && !revoked && <button type="button" onClick={() => setConfirmRotate(true)} className={secondaryButton} aria-label={`更换 ${item.name}`}><RefreshCw size={13}/>更换</button>}</div>{item.kind === 'default' && !revoked && confirmRotate && <div className="mt-4 flex flex-col gap-3 rounded-xl border border-danger/30 bg-danger-soft p-4 sm:flex-row sm:items-center"><p className="flex-1 text-xs leading-5 text-danger">更换后旧 Key 立即失效，仍在使用它的程序会马上停止工作，此操作不能恢复。新 Key 只显示一次。</p><div className="flex gap-2"><button type="button" disabled={pending === 'rotate'} onClick={() => setConfirmRotate(false)} className={secondaryButton}><X size={13}/>取消</button><button type="button" disabled={pending === 'rotate'} onClick={() => void rotateDefault()} className={dangerButton}>{pending === 'rotate' ? '更换中…' : '确认更换'}</button></div></div>}{confirmRevoke === item.id && <div className="mt-4 flex flex-col gap-3 rounded-xl border border-danger/30 bg-danger-soft p-4 sm:flex-row sm:items-center"><p className="flex-1 text-xs leading-5 text-danger">撤销后使用此 Key 的程序会立即停止工作，此操作不能恢复。</p><div className="flex gap-2"><button type="button" disabled={pending === `revoke:${item.id}`} onClick={() => setConfirmRevoke(null)} className={secondaryButton}><X size={13}/>取消</button><button type="button" disabled={pending === `revoke:${item.id}`} onClick={() => void revoke(item.id)} className={dangerButton}>{pending === `revoke:${item.id}` ? '撤销中…' : '确认撤销'}</button></div></div>}</article>})}</div>}
      </Panel>
    </div>
    <Panel title="调用方式" description="API Key 只用于 AccessHub 网关，不会发送给上游服务。"><pre className="overflow-x-auto rounded-xl dark deep-card p-4 text-xs leading-6 text-muted-foreground"><code>{`curl https://l2cl.link/api/gateway/{service}/{api} \\\n  -H "Authorization: Bearer ahk_…"`}</code></pre></Panel>
  </div>
}
