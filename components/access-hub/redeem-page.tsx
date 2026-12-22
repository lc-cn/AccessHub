'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { KeyRound, TicketCheck } from 'lucide-react'
import { Notice } from './ui'
import { HttpError, requestJson } from '@/lib/http-client'

type RedeemNotice = { tone: 'error' | 'success'; text: string; needsProfileHub?: boolean }
type RedeemResult = { kind: 'credits'; credits: number } | { kind: 'plan'; plan?: string } | { kind: 'external'; project: string; months: number }

export function RedeemPage({ authenticated, onChanged, onSignIn }: { authenticated: boolean; onChanged: () => Promise<void>; onSignIn: () => Promise<void> }) {
  const [code, setCode] = useState('')
  const [redeeming, setRedeeming] = useState(false)
  const [notice, setNotice] = useState<RedeemNotice | null>(null)

  useEffect(() => {
    const pendingCode = sessionStorage.getItem('accesshub:pending-redeem-code')
    if (!pendingCode) return
    setCode(pendingCode)
    sessionStorage.removeItem('accesshub:pending-redeem-code')
  }, [])

  const redeem = async () => {
    if (!authenticated) return onSignIn()
    if (!code.trim()) return setNotice({ tone: 'error', text: '请输入兑换码' })
    setRedeeming(true); setNotice(null)
    try {
      const result = await requestJson<RedeemResult>('/api/redeem', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })
      setNotice({ tone: 'success', text: redeemedText(result) })
      setCode(''); await onChanged()
    } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : '核销失败，请检查兑换码', needsProfileHub: error instanceof HttpError && error.code === 'profilehub_not_linked' }) }
    finally { setRedeeming(false) }
  }

  return <RedeemPanel authenticated={authenticated} code={code} setCode={setCode} redeeming={redeeming} notice={notice} redeem={redeem}/>
}

function RedeemPanel({ authenticated, code, setCode, redeeming, notice, redeem }: { authenticated: boolean; code: string; setCode: (code: string) => void; redeeming: boolean; notice: RedeemNotice | null; redeem: () => Promise<void> }) { return <section className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(340px,.9fr)]"><article className="relative overflow-hidden dark deep-card p-7 text-white"><div className="absolute -right-12 -top-16 size-52 rounded-full bg-primary/30 blur-3xl"/><div className="relative"><span className="grid size-10 place-items-center rounded-xl bg-foreground/10"><TicketCheck size={19}/></span><p className="mt-8 text-xs font-medium text-muted-foreground">核销兑换码</p><h2 className="mt-2 max-w-lg text-2xl font-semibold tracking-tight">为当前账户添加访问权益</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">每个兑换码只能核销一次。权益期限从成功核销这一刻开始计算。</p><div className="mt-7 flex flex-col gap-2 sm:flex-row"><input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} onKeyDown={(event) => { if (event.key === 'Enter') void redeem() }} disabled={!authenticated || redeeming} aria-label="兑换码" autoCapitalize="characters" autoComplete="off" spellCheck={false} className="access-input min-h-12 min-w-0 font-mono sm:flex-1" placeholder={authenticated ? 'AFD-XXXXXXXX-XXXXXXXX' : '登录后输入兑换码'}/><button onClick={() => void redeem()} disabled={redeeming} className="btn btn-primary min-h-12 px-5">{!authenticated ? '使用 ProfileHub 登录' : redeeming ? '核销中…' : '立即核销'}</button></div>{notice && <div className="mt-3"><Notice value={notice}/>{notice.needsProfileHub && <Link href="/login?next=/redeem-codes" onClick={() => sessionStorage.setItem('accesshub:pending-redeem-code', code)} className="mt-2 inline-flex min-h-8 items-center text-sm font-medium text-white underline underline-offset-4">用 ProfileHub 重新登录</Link>}</div>}</div></article><article className="soft-card p-6"><div className="flex items-start justify-between"><div><p className="text-xs font-medium text-tone">获取方式</p><h3 className="mt-1 text-lg font-semibold">如何从爱发电获取兑换码</h3></div><KeyRound size={19} className="text-muted-foreground"/></div><ol className="mt-6 space-y-5">{[['01', '在概览选择权益', '点击对应 Plan 的“立即购买此权益”，直接进入爱发电结算。'], ['02', '支付后查看爱发电私信', '订单确认有效后，系统会把专属兑换码发送到你的爱发电私信。'], ['03', '返回这里完成核销', '登录 AccessHub 并输入兑换码，权益期限从核销成功时开始。']].map(([index, title, detail]) => <li key={index} className="grid grid-cols-[32px_1fr] gap-3"><span className="font-mono text-xs text-muted-foreground">{index}</span><span><strong className="block text-sm font-medium">{title}</strong><span className="mt-1 block text-xs leading-5 text-muted-foreground">{detail}</span></span></li>)}</ol><a href="https://afdian.com/message" target="_blank" rel="noreferrer" className="mt-6 inline-flex text-xs font-medium text-primary">打开爱发电私信 →</a></article></section> }

function redeemedText(result: RedeemResult) {
  if (result.kind === 'credits') return `已增加 ${Number(result.credits).toLocaleString()} credits`
  if (result.kind === 'external') return `已兑换，「${result.project}」将为你开通 ${result.months} 个月`
  return `已加入「${result.plan}」，权益立即生效`
}
