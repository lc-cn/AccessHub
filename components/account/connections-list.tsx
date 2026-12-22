'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { HeartHandshake, Link2, ShieldCheck, Unlink } from 'lucide-react'
import { authClient } from '@/lib/auth-client'
import { requestJson } from '@/lib/http-client'
import { Feedback, Status, dangerButton, formatDate, primaryButton, secondaryButton } from './ui'

type Identity = { id: string; provider: string; createdAt: Date }
type FeedbackState = { tone: 'success' | 'error' | 'info'; text: string } | null
const providers = {
  profilehub: { label: 'ProfileHub', description: '你的登录账号，不能自行解除', icon: ShieldCheck },
  afdian: { label: '爱发电', description: '识别你的购买订单，不能用来登录', icon: HeartHandshake },
} as const

function linkErrorText(code: string) {
  if (code === 'account_already_linked_to_different_user') return '这个身份已经绑定在另一个 AccessHub 账户上，不能重复绑定。请换一个身份，或联系管理员处理。'
  if (code === 'access_denied') return '你取消了授权，没有完成绑定。'
  return `绑定没有完成，请重试。如果仍然失败，请把错误代码告诉管理员：${/^\w{1,60}$/.test(code) ? code : 'unknown'}`
}

export function ConnectionsList({ identities, linkError, afdianAvailable }: { identities: Identity[]; linkError: string | null; afdianAvailable: boolean }) {
  const router = useRouter()
  const [pending, setPending] = useState('')
  const [confirming, setConfirming] = useState<Identity | null>(null)
  const [feedback, setFeedback] = useState<FeedbackState>(linkError ? { tone: 'error', text: linkErrorText(linkError) } : null)
  const byProvider = new Map(identities.map((item) => [item.provider, item]))

  const linkAfdian = async () => {
    setPending('afdian'); setFeedback({ tone: 'info', text: '正在前往爱发电确认绑定…' })
    try {
      const result = await authClient.linkSocial({ provider: 'afdian', callbackURL: '/account/connections', errorCallbackURL: '/account/connections' })
      if (result?.error) throw new Error(result.error.message || '开始绑定失败。')
    } catch (error) {
      const message = error instanceof Error ? error.message : '开始绑定失败。'
      if (message.includes('近期')) { window.location.assign('/reauthenticate?next=/account/connections'); return }
      setFeedback({ tone: 'error', text: message })
      setPending('')
    }
  }
  const unlink = async (identity: Identity) => {
    setPending(identity.id); setFeedback(null)
    try {
      await requestJson(`/api/account/identities/${encodeURIComponent(identity.id)}`, { method: 'DELETE' })
      setFeedback({ tone: 'success', text: '爱发电绑定已解除。' })
      setConfirming(null); router.refresh()
    } catch (error) {
      const message = error instanceof Error ? error.message : '解除绑定失败。'
      if (message.includes('近期')) { window.location.assign('/reauthenticate?next=/account/connections'); return }
      setFeedback({ tone: 'error', text: message })
    } finally { setPending('') }
  }

  return <div className="space-y-4">{feedback && <Feedback tone={feedback.tone}>{feedback.text}</Feedback>}{(['profilehub', 'afdian'] as const).map((provider) => {
    const meta = providers[provider]
    const Icon = meta.icon
    const identity = byProvider.get(provider)
    const unavailable = provider === 'afdian' && !afdianAvailable
    const isConfirming = confirming?.id === identity?.id
    return <article key={provider} className={`rounded-2xl border p-4 transition duration-200 ${identity ? 'border-border bg-card' : 'border-border bg-muted/60'}`}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center"><span className={`grid size-11 shrink-0 place-items-center rounded-xl ${identity ? 'bg-primary-soft text-primary-soft-foreground' : 'bg-card text-muted-foreground ring-1 ring-border'}`}><Icon size={19} strokeWidth={1.8}/></span><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><h3 className="text-sm font-semibold">{meta.label}</h3><Status tone={identity ? 'green' : unavailable ? 'slate' : 'amber'}>{identity ? '已绑定' : unavailable ? '未配置' : '未绑定'}</Status></div><p className="mt-1 text-xs leading-5 text-muted-foreground">{identity ? `${meta.description} · 绑定于 ${formatDate(identity.createdAt)}` : meta.description}</p></div>{provider === 'profilehub' ? null : identity ? <button disabled={pending === identity.id} onClick={() => setConfirming(identity)} className={secondaryButton}><Unlink size={14}/>解除绑定</button> : <button disabled={pending === provider || unavailable} onClick={() => void linkAfdian()} className={unavailable ? secondaryButton : primaryButton}><Link2 size={14}/>{unavailable ? '暂不可用' : pending === provider ? '跳转中…' : '去绑定'}</button>}</div>
      {isConfirming && identity && <div className="mt-4 flex flex-col gap-3 rounded-xl border border-danger/30 bg-danger-soft p-4 sm:flex-row sm:items-center"><p className="flex-1 text-xs leading-5 text-danger">解除后，新的爱发电订单不会自动归到这个账户。已有订单和权益不会被删除。</p><div className="flex gap-2"><button onClick={() => setConfirming(null)} className={secondaryButton}>取消</button><button disabled={pending === identity.id} onClick={() => void unlink(identity)} className={dangerButton}>{pending === identity.id ? '正在解除…' : '确认解除'}</button></div></div>}
    </article>
  })}</div>
}
