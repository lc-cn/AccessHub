'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, KeyRound, RefreshCw, ShieldCheck } from 'lucide-react'
import type { AdminState } from '@/lib/admin-role'
import { authClient } from '@/lib/auth-client'

const notices = {
  denied: { title: '你不是管理员', text: '管理员由 ProfileHub 中 AccessHub 应用的角色决定。如果你应该有权限，请联系组织负责人分配角色，然后重新打开此页。' },
  sign_in_again: { title: '需要重新登录', text: '还没有读到你在 ProfileHub 的角色，或登录已过期。使用 ProfileHub 登录一次即可继续。' },
  unavailable: { title: '暂时无法确认管理员身份', text: '现在连接不上 ProfileHub，请稍后重试。用户的登录状态、订单和额度不受影响。' },
}

/** Shown instead of the admin pages when ProfileHub decides who may open them. */
export function AdminAccessNotice({ state }: { state: Exclude<AdminState, 'admin'> }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const { title, text } = notices[state]
  const signIn = async () => {
    setPending(true); setError('')
    const result = await authClient.signIn.social({ provider: 'profilehub', callbackURL: '/admin', errorCallbackURL: '/login?next=%2Fadmin' })
    if (result?.error) { setError('ProfileHub 登录暂时不可用，请稍后重试。'); setPending(false) }
  }
  return <main className="flex min-h-dvh items-center justify-center bg-background p-5 text-foreground">
    <section className="soft-card w-full max-w-md p-7 sm:p-9">
      <ShieldCheck size={24} aria-hidden className="text-jade"/>
      <h1 className="mt-4 text-xl font-semibold">{title}</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{text}</p>
      <div className="mt-6 flex flex-col gap-3">
        {state === 'sign_in_again' && <button type="button" disabled={pending} onClick={() => void signIn()} className="btn btn-primary min-h-11 w-full"><KeyRound size={16} aria-hidden/>{pending ? '正在跳转…' : '使用 ProfileHub 登录'}</button>}
        {state === 'unavailable' && <button type="button" onClick={() => window.location.reload()} className="btn btn-primary min-h-11 w-full"><RefreshCw size={16} aria-hidden/>重试</button>}
        <Link href="/dashboard" className="btn btn-secondary min-h-11 w-full"><ArrowLeft size={16} aria-hidden/>返回个人空间</Link>
      </div>
      {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
    </section>
  </main>
}
