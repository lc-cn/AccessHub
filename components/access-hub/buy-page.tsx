'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowRight, CircleCheck, ExternalLink, LoaderCircle, PackageOpen, TicketCheck, Zap } from 'lucide-react'
import { requestJson } from '@/lib/http-client'
import type { CheckoutState } from '@/lib/storefront'

type Item = { id: string; name: string; description: string; months: number }
type Props = { projectName: string; siteUrl: string | null; items: Item[]; account: { name: string; email: string }; linked: boolean; path: string; since: string }

const POLL_MS = 4000

export function BuyPage({ projectName, siteUrl, items, account, linked, path, since }: Props) {
  const [chosen, setChosen] = useState(items[0].id)
  const [paying, setPaying] = useState<string | null>(null)
  const [state, setState] = useState<CheckoutState>('waiting')
  const heading = useRef<HTMLHeadingElement>(null)
  const item = items.find((option) => option.id === (paying ?? chosen))!
  const login = `/login?next=${encodeURIComponent(path)}`

  useEffect(() => {
    if (!paying || state !== 'waiting') return
    let timer: ReturnType<typeof setTimeout>
    let stopped = false
    const check = async () => {
      // A failed check is not a failed payment, so keep asking.
      const next = document.hidden ? null : await requestJson<{ state: CheckoutState }>(`/api/buy/status?${new URLSearchParams({ sku: paying, since })}`).then((result) => result.state, () => null)
      if (stopped) return
      if (next && next !== 'waiting') setState(next)
      else timer = setTimeout(() => void check(), POLL_MS)
    }
    timer = setTimeout(() => void check(), POLL_MS)
    return () => { stopped = true; clearTimeout(timer) }
  }, [paying, since, state])
  useEffect(() => { if (paying) heading.current?.focus() }, [paying, state])

  if (paying) return <Frame>
    <div role="status">
      <Tile tone={state === 'done' ? 'success' : 'tone'}>{state === 'done' ? <CircleCheck size={19} aria-hidden/> : state === 'code' ? <TicketCheck size={19} aria-hidden/> : <LoaderCircle size={19} aria-hidden className="animate-spin motion-reduce:animate-none"/>}</Tile>
      <h1 ref={heading} tabIndex={-1} className="mt-5 text-xl font-semibold outline-none [overflow-wrap:anywhere]">{state === 'done' ? '付款成功，已经到账' : state === 'code' ? '付款成功，还差一步兑换' : '在爱发电完成付款'}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{state === 'done' ? `“${projectName}”已收到这次购买，回去就能继续使用。` : state === 'code' ? '这次没能自动到账。兑换码已发到付款账号的爱发电私信，用它兑换即可。' : '付款页已在新标签页打开。付款后不用操作，这里会自动更新，通常不到一分钟。'}</p>
    </div>
    <div className="mt-6 flex flex-col gap-2">
      {state === 'code' && <Link href="/redeem-codes" className="btn btn-primary min-h-12">去兑换<ArrowRight size={15} aria-hidden/></Link>}
      {state === 'done' && siteUrl && <a href={siteUrl} rel="noreferrer" className="btn btn-primary min-h-12">返回 {projectName}<ArrowRight size={15} aria-hidden/></a>}
      {state === 'waiting' && <><a href={`/api/buy?sku=${encodeURIComponent(paying)}`} target="_blank" rel="noreferrer" className="btn btn-secondary min-h-12">重新打开付款页<ExternalLink size={15} aria-hidden/></a><button type="button" onClick={() => setPaying(null)} className="btn btn-ghost">返回修改</button></>}
    </div>
    {state === 'waiting' && <p className="mt-5 text-xs text-muted-foreground">已经付款但一直没有更新？兑换码会发到你的爱发电私信，<Link href="/redeem-codes" className="font-medium text-primary underline-offset-4 hover:underline">用它兑换</Link>同样有效。请不要重复付款。</p>}
  </Frame>

  return <Frame>
    <h1 className="text-xl font-semibold [overflow-wrap:anywhere]">购买“{projectName}”</h1>
    <p className="mt-1 text-sm text-muted-foreground">在爱发电付款，确认后自动到账。</p>
    <fieldset className="mt-6 space-y-2"><legend className="mb-2 text-sm font-medium">商品</legend>
      {items.map((option) => <label key={option.id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-card px-4 py-3 has-checked:border-primary has-checked:bg-primary-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary">
        <input type="radio" name="sku" value={option.id} checked={option.id === chosen} onChange={() => setChosen(option.id)} className="mt-1 accent-primary"/>
        <span className="min-w-0 flex-1"><strong className="block text-sm font-semibold [overflow-wrap:anywhere]">{option.name}</strong>{option.description && <span className="mt-0.5 block text-xs text-muted-foreground">{option.description}</span>}</span>
        <span className="shrink-0 text-sm tabular-nums">{option.months} 个月</span>
      </label>)}
    </fieldset>
    <div className="mt-5 rounded-xl bg-muted/60 px-4 py-3 text-sm"><p className="text-xs text-muted-foreground">到账账号</p><p className="mt-0.5 font-medium [overflow-wrap:anywhere]">{account.name}</p><p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{account.email}</p><Link href={login} className="mt-1 inline-flex min-h-8 items-center text-xs font-medium text-primary underline-offset-4 hover:underline pointer-coarse:min-h-11">换一个账号</Link></div>
    {linked ? <>
      <a href={`/api/buy?sku=${encodeURIComponent(item.id)}`} target="_blank" rel="noreferrer" onClick={() => { setState('waiting'); setPaying(item.id) }} className="btn btn-primary mt-6 min-h-12 w-full">前往爱发电付款<ExternalLink size={15} aria-hidden/></a>
      <p className="mt-3 text-xs text-muted-foreground">价格以爱发电页面为准。留言里会预先填好一串 AH- 开头的编号，用来识别是谁付的款，请不要改动。</p>
    </> : <Link href={login} className="btn btn-primary mt-6 min-h-12 w-full">先用 ProfileHub 重新登录</Link>}
  </Frame>
}

export function ProductMissing() {
  return <Frame><Tile tone="tone"><PackageOpen size={19} aria-hidden/></Tile><h1 className="mt-5 text-xl font-semibold">这个商品现在买不了</h1><p className="mt-1 text-sm text-muted-foreground">它可能已经停售，或链接不完整。请回到来源网站重新打开。</p><Link href="/dashboard" className="btn btn-secondary mt-6 min-h-12 w-full">返回控制台</Link></Frame>
}

function Tile({ tone, children }: { tone: 'success' | 'tone'; children: ReactNode }) { return <span className={`grid size-10 place-items-center rounded-xl ${tone === 'success' ? 'bg-success-soft text-success' : 'bg-tone-soft text-tone'}`}>{children}</span> }

function Frame({ children }: { children: ReactNode }) {
  return <main data-tone="amber" className="flex min-h-dvh items-center justify-center px-4 py-10"><div className="w-full max-w-md">
    <Link href="/dashboard" className="mb-6 flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground"><Zap size={18} fill="currentColor" aria-hidden/></span><strong>AccessHub</strong></Link>
    <section className="soft-card p-6 sm:p-7">{children}</section>
  </div></main>
}
