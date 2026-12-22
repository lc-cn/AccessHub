'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Activity, ArrowLeft, BadgeCheck, CreditCard, Link2, ReceiptText, ShieldCheck, UserRound } from 'lucide-react'
import { AppFrame } from '@/components/shell/app-frame'
import { signOutDestination } from '@/lib/auth-client'

const items = [
  { href: '/account', label: '账户概览', icon: UserRound, tone: 'rose' },
  { href: '/account/profile', label: '个人资料', icon: BadgeCheck, tone: 'rose' },
  { href: '/account/security', label: '登录与安全', icon: ShieldCheck, tone: 'rose' },
  { href: '/account/connections', label: '账号绑定', icon: Link2, tone: 'rose' },
  { href: '/account/entitlements', label: '我的权益', icon: CreditCard, tone: 'amber' },
  { href: '/account/usage', label: '用量明细', icon: Activity, tone: 'coral' },
  { href: '/account/orders', label: '我的订单', icon: ReceiptText, tone: 'amber' },
] as const

export function AccountShell({ user, children }: { user: { name: string; email: string; image?: string | null }; children: React.ReactNode }) {
  const pathname = usePathname()
  const current = items.find((item) => item.href === pathname)
  const signOut = async () => { window.location.assign(await signOutDestination()) }
  return <AppFrame
    homeHref="/dashboard"
    caption="个人中心"
    groups={[{ label: '个人中心', items: items.map((item) => ({ ...item, current: item === current })) }]}
    user={user}
    userDetail={user.email}
    onSignOut={() => void signOut()}
    breadcrumb={current ? `个人中心 / ${current.label}` : '个人中心'}
    tone={current?.tone ?? 'rose'}
    navTop={<Link href="/dashboard" className="btn btn-ghost w-full justify-start px-3"><ArrowLeft size={16} aria-hidden/>返回控制台</Link>}
  >{children}</AppFrame>
}
