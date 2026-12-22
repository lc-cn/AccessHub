'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowRight, CircleAlert, CircleCheck, ExternalLink, TicketCheck } from 'lucide-react'
import { formatDuration } from '@/components/admin/format'
import { HttpError, requestJson } from '@/lib/http-client'
import { keepRedeemCode, takeRedeemCode } from '@/lib/pending-redeem-code'
import { codeFromFragment, normalizeRedeemCode } from '@/lib/redeem-code'
import type { RedeemPreview } from '@/lib/redeem-preview'

type RedeemResult = { kind: 'credits'; credits: number } | { kind: 'plan'; plan?: string } | { kind: 'external'; project: string; siteUrl: string | null; months: number }
type Step = { name: 'enter' } | { name: 'confirm'; preview: RedeemPreview } | { name: 'done'; result: RedeemResult }
type Problem = { text: string; code?: string }

const post = <T,>(url: string, body: { code: string; accountId?: string }) => requestJson<T>(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const problemOf = (error: unknown): Problem => ({ text: error instanceof Error ? error.message : '兑换没有完成，请稍后重试', code: error instanceof HttpError ? error.code : undefined })

export function RedeemPage({ onChanged }: { onChanged: () => Promise<void> }) {
  const [code, setCode] = useState('')
  const [step, setStep] = useState<Step>({ name: 'enter' })
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const check = useCallback(async (input: string) => {
    const value = normalizeRedeemCode(input)
    if (!value) { setProblem({ text: '请输入兑换码' }); return false }
    setCode(value); setPending(true); setProblem(null)
    try { setStep({ name: 'confirm', preview: await post<RedeemPreview>('/api/redeem/preview', { code: value }) }); return true }
    catch (error) { setStep({ name: 'enter' }); setProblem(problemOf(error)); return false }
    finally { setPending(false) }
  }, [])

  // A code from a link, an order or before signing in only opens the confirmation. It is never redeemed by itself.
  useEffect(() => {
    const open = () => {
      const linked = codeFromFragment(window.location.hash)
      if (linked) window.history.replaceState(null, '', window.location.pathname + window.location.search)
      const kept = takeRedeemCode()
      if (linked || kept) void check(linked || kept)
    }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [check])
  useEffect(() => { if (step.name !== 'enter') heading.current?.focus() }, [step.name])

  const redeem = async (preview: RedeemPreview) => {
    setPending(true); setProblem(null)
    try {
      const result = await post<RedeemResult>('/api/redeem', { code: preview.code, accountId: preview.account.id })
      setCode(''); setStep({ name: 'done', result })
      await onChanged()
    } catch (error) {
      const problem = problemOf(error)
      if (problem.code !== 'account_changed') return setProblem(problem)
      // Show the account that is signed in now and why the confirmation is back, or why that account cannot redeem.
      if (await check(preview.code)) setProblem(problem)
      await onChanged()
    } finally { setPending(false) }
  }
  const restart = () => { setCode(''); setProblem(null); setStep({ name: 'enter' }) }
  const submit = (event: FormEvent) => { event.preventDefault(); void check(code) }

  return <section className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(340px,.9fr)]">
    <article className="soft-card p-6 sm:p-7">
      {step.name === 'enter' && <form onSubmit={submit}>
        <span className="grid size-10 place-items-center rounded-xl bg-tone-soft text-tone"><TicketCheck size={19} aria-hidden/></span>
        <h2 className="mt-5 text-xl font-semibold">输入兑换码</h2>
        <p className="mt-1 text-sm text-muted-foreground">先查看兑换码的内容，确认后才会使用。</p>
        <label className="mt-6 block text-sm font-medium" htmlFor="redeem-code">兑换码</label>
        <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
          <input id="redeem-code" value={code} onChange={(event) => setCode(event.target.value)} readOnly={pending} aria-invalid={Boolean(problem)} aria-describedby={problem ? 'redeem-problem' : undefined} autoCapitalize="characters" autoComplete="off" spellCheck={false} className="access-input min-h-12 min-w-0 font-mono sm:flex-1" placeholder="粘贴兑换码"/>
          <button disabled={pending} className="btn btn-primary min-h-12 px-5">{pending ? '正在查看…' : '查看内容'}</button>
        </div>
        {problem && <ProblemText problem={problem} code={code}/>}
      </form>}

      {step.name === 'confirm' && <div>
        <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold outline-none">确认兑换内容</h2>
        <p className="mt-1 text-sm text-muted-foreground">每个兑换码只能使用一次，兑换后不能转给其他账号。</p>
        <dl className="mt-6 divide-y divide-border rounded-xl border border-border bg-card px-4 text-sm">
          <Row label="内容"><strong className="font-semibold">{step.preview.title}</strong></Row>
          <Row label="时长">{formatDuration(step.preview.durationValue, step.preview.durationUnit)}{step.preview.kind === 'external' ? '' : '，从兑换时开始计算'}</Row>
          <Row label="兑换到账号">{step.preview.account.name}<span className="block text-xs text-muted-foreground">{step.preview.account.email}</span></Row>
          <Row label="兑换码"><code>{step.preview.code}</code></Row>
        </dl>
        {step.preview.kind === 'external' && <p className="mt-4 rounded-xl bg-warning-soft px-4 py-3 text-sm text-warning">请确认你平时用同一个 ProfileHub 账号登录“{step.preview.projectName}”，否则开通的内容不会出现在那边。</p>}
        {problem && <ProblemText problem={problem} code={step.preview.code}/>}
        <div className="mt-6 flex flex-col gap-2 sm:flex-row"><button type="button" disabled={pending} onClick={() => void redeem(step.preview)} className="btn btn-primary min-h-12 px-5">{pending ? '正在兑换…' : '确认兑换'}</button><button type="button" disabled={pending} onClick={restart} className="btn btn-secondary min-h-12 px-5">换一个兑换码</button></div>
        <p className="mt-4 text-xs text-muted-foreground">不是这个账号？<Link href="/login?next=/redeem-codes" onClick={() => keepRedeemCode(step.preview.code)} className="ml-1 rounded font-medium text-primary underline-offset-4 hover:underline">换账号登录</Link>，兑换码会保留。</p>
      </div>}

      {step.name === 'done' && <Done result={step.result} heading={heading} onAgain={restart}/>}
    </article>

    <article className="soft-card p-6">
      <h2 className="text-base font-semibold">兑换码在哪里</h2>
      <ul className="mt-4 space-y-4 text-sm">
        <li><strong className="font-medium">在爱发电购买</strong><p className="mt-0.5 text-xs text-muted-foreground">付款确认后，兑换码会发到你的爱发电私信。</p><a href="https://afdian.com/message" target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-8 items-center gap-1 rounded text-primary underline-offset-4 hover:underline pointer-coarse:min-h-11">打开爱发电私信<ExternalLink size={13} aria-hidden/></a></li>
        <li><strong className="font-medium">没有收到私信</strong><p className="mt-0.5 text-xs text-muted-foreground">绑定购买时用的爱发电账号后，也可以在订单里找到。</p><Link href="/account/orders" className="mt-1 inline-flex min-h-8 items-center gap-1 rounded text-primary underline-offset-4 hover:underline pointer-coarse:min-h-11">查看我的订单<ArrowRight size={13} aria-hidden/></Link></li>
        <li><strong className="font-medium">别人发给你的</strong><p className="mt-0.5 text-xs text-muted-foreground">打开对方给的链接，或把兑换码粘贴到这里。</p></li>
      </ul>
    </article>
  </section>
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex items-baseline justify-between gap-4 py-3"><dt className="shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 text-right [overflow-wrap:anywhere]">{children}</dd></div>
}

function ProblemText({ problem, code }: { problem: Problem; code: string }) {
  const link = problem.code === 'profilehub_not_linked' ? { href: '/login?next=/redeem-codes', label: '用 ProfileHub 重新登录', keep: true }
    : problem.code === 'redeemed_by_you' ? { href: '/account/entitlements', label: '查看我的权益', keep: false } : null
  return <div id="redeem-problem" role="alert" className="mt-4 flex items-start gap-2.5 rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger"><CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0"/><div className="min-w-0"><p>{problem.text}</p>{link && <Link href={link.href} onClick={() => { if (link.keep) keepRedeemCode(normalizeRedeemCode(code)) }} className="mt-1 inline-flex min-h-8 items-center rounded font-medium underline underline-offset-4 pointer-coarse:min-h-11">{link.label}</Link>}</div></div>
}

function Done({ result, heading, onAgain }: { result: RedeemResult; heading: React.RefObject<HTMLHeadingElement | null>; onAgain: () => void }) {
  const external = result.kind === 'external'
  const title = external ? `“${result.project}”正在为你开通` : '兑换成功'
  const detail = result.kind === 'credits' ? `已增加 ${result.credits.toLocaleString('zh-CN')} Credits，现在就可以使用。`
    : external ? `已购买 ${result.months} 个月，通常很快就会到账。用同一个 ProfileHub 账号登录后查看。` : `已加入“${result.plan ?? '订阅计划'}”，权益立即生效。`
  return <div>
    <span className="grid size-10 place-items-center rounded-xl bg-success-soft text-success"><CircleCheck size={19} aria-hidden/></span>
    <h2 ref={heading} tabIndex={-1} className="mt-5 text-xl font-semibold outline-none [overflow-wrap:anywhere]">{title}</h2>
    <p className="mt-1 text-sm text-muted-foreground">{detail}</p>
    <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      {external && result.siteUrl && <a href={result.siteUrl} rel="noreferrer" className="btn btn-primary">前往 {result.project}<ArrowRight size={15} aria-hidden/></a>}
      <Link href="/account/entitlements" className={`btn ${external && result.siteUrl ? 'btn-secondary' : 'btn-primary'}`}>{external ? '查看开通进度' : '查看我的权益'}</Link>
      <button type="button" onClick={onAgain} className="btn btn-ghost">继续兑换</button>
    </div>
  </div>
}
