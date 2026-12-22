'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ExternalLink, Fingerprint, Laptop, MailCheck, MonitorX, X } from 'lucide-react'
import { requestJson } from '@/lib/http-client'
import { Feedback, Panel, Status, dangerButton, formatDate, primaryButton, secondaryButton } from './ui'

type SessionItem = { id: string; createdAt: Date; updatedAt: Date; expiresAt: Date; ipAddress: string | null; userAgent: string | null; current: boolean }
type FeedbackState = { tone: 'success' | 'error' | 'info'; text: string } | null

export function SecuritySettings({ email, emailVerified, profileHubSecurityUrl, sessions }: { email: string; emailVerified: boolean; profileHubSecurityUrl: string | null; sessions: SessionItem[] }) {
  const router = useRouter()
  const [feedback, setFeedback] = useState<FeedbackState>(null)
  const [pending, setPending] = useState('')
  const [confirmSession, setConfirmSession] = useState<string | 'all' | null>(null)
  const run = async (key: string, task: () => Promise<void>, success: string) => {
    setPending(key); setFeedback(null)
    try { await task(); setFeedback({ tone: 'success', text: success }); setConfirmSession(null); router.refresh() }
    catch (error) { const message = error instanceof Error ? error.message : '操作失败，请稍后重试。'; if (message.includes('近期')) { window.location.assign('/reauthenticate?next=/account/security'); return }; setFeedback({ tone: 'error', text: message }) }
    finally { setPending('') }
  }
  const revoke = (id: string) => run(`session:${id}`, async () => { await requestJson(`/api/account/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }) }, '该设备会话已结束。')
  const revokeOthers = () => run('others', async () => { await requestJson('/api/account/sessions/revoke-others', { method: 'POST' }) }, '其他设备会话已全部结束。')

  return <div className="space-y-6">
    {feedback && <Feedback tone={feedback.tone}>{feedback.text}</Feedback>}
    <Panel title="登录账号" description="邮箱、密码、Passkey 和验证器都在 ProfileHub 管理。">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <span className="grid size-10 place-items-center rounded-xl bg-tone-soft text-tone"><MailCheck size={18}/></span>
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{email}</p><div className="mt-2"><Status tone={emailVerified ? 'green' : 'amber'}>{emailVerified ? '邮箱已验证' : '邮箱未验证'}</Status></div></div>
        {profileHubSecurityUrl && <a href={profileHubSecurityUrl} target="_blank" rel="noreferrer" className={primaryButton}><Fingerprint size={14}/>前往 ProfileHub 管理<ExternalLink size={13}/></a>}
      </div>
    </Panel>
    <Panel title="登录设备" description="会话到期后自动失效。发现陌生设备时，先结束会话，再到 ProfileHub 修改密码。"><div className="divide-y divide-border">{sessions.map((item) => <div key={item.id} className="py-4 first:pt-0 last:pb-0"><div className="flex items-center gap-4"><span className={`grid size-10 shrink-0 place-items-center rounded-xl ${item.current ? 'bg-success-soft text-success' : 'bg-muted/60 text-muted-foreground'}`}><Laptop size={18}/></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-medium">{deviceName(item.userAgent)}</p>{item.current && <Status tone="green">当前设备</Status>}</div><p className="mt-1 truncate text-2xs text-muted-foreground">{browserName(item.userAgent)} · {item.ipAddress || 'IP 未记录'}</p><p className="mt-1 text-2xs tabular-nums text-muted-foreground">最近活动 {formatDate(item.updatedAt, true)} · {formatDate(item.expiresAt, true)} 到期</p></div>{!item.current && <button disabled={pending === `session:${item.id}`} onClick={() => setConfirmSession(item.id)} className="rounded-lg px-3 py-2 text-xs font-medium text-danger transition hover:bg-danger-soft active:translate-y-px"><MonitorX size={14} className="mr-1.5 inline"/>结束</button>}</div>{confirmSession === item.id && <Confirm text="结束后，这台设备需要重新登录。" pending={pending === `session:${item.id}`} onCancel={() => setConfirmSession(null)} onConfirm={() => void revoke(item.id)}/>}</div>)}</div>{sessions.length > 1 && <div className="mt-5 border-t border-border pt-5">{confirmSession === 'all' ? <Confirm text={`确认结束另外 ${sessions.length - 1} 个设备的会话？当前设备不受影响。`} pending={pending === 'others'} onCancel={() => setConfirmSession(null)} onConfirm={() => void revokeOthers()}/> : <button onClick={() => setConfirmSession('all')} className={dangerButton}><MonitorX size={14}/>结束其他所有会话</button>}</div>}</Panel>
  </div>
}

function Confirm({ text, pending, onCancel, onConfirm }: { text: string; pending: boolean; onCancel: () => void; onConfirm: () => void }) { return <div className="mt-4 flex flex-col gap-3 rounded-xl border border-danger/30 bg-danger-soft p-4 sm:flex-row sm:items-center"><p className="flex-1 text-xs leading-5 text-danger">{text}</p><div className="flex gap-2"><button disabled={pending} onClick={onCancel} className={secondaryButton}><X size={13}/>取消</button><button disabled={pending} onClick={onConfirm} className={dangerButton}>{pending ? '处理中…' : '确认结束'}</button></div></div> }
function deviceName(userAgent: string | null) { if (!userAgent) return '未知设备'; if (/iPhone|iPad/i.test(userAgent)) return 'iPhone / iPad'; if (/Android/i.test(userAgent)) return 'Android 设备'; if (/Macintosh/i.test(userAgent)) return 'Mac'; if (/Windows/i.test(userAgent)) return 'Windows 设备'; if (/Linux/i.test(userAgent)) return 'Linux 设备'; return '浏览器设备' }
function browserName(userAgent: string | null) { if (!userAgent) return '浏览器未知'; if (/Edg\//.test(userAgent)) return 'Microsoft Edge'; if (/Chrome\//.test(userAgent)) return 'Google Chrome'; if (/Firefox\//.test(userAgent)) return 'Firefox'; if (/Safari\//.test(userAgent)) return 'Safari'; return '浏览器未知' }
