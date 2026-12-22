'use client'

import Link from 'next/link'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { LogOut, Menu, X, Zap, type LucideIcon } from 'lucide-react'
import { ThemeSwitch } from './theme-switch'
import type { Tone } from './page-heading'

export type FrameUser = { name: string; image?: string | null }
export type FrameNavItem = { href: string; label: string; icon: LucideIcon; tone: Tone; current: boolean }
export type FrameNavGroup = { label: string; items: FrameNavItem[] }

type Props = {
  homeHref: string
  caption: string
  groups: FrameNavGroup[]
  loadingNav?: boolean
  user: FrameUser | null
  userDetail: string
  onSignOut: () => void
  breadcrumb: string
  tone: Tone
  actions?: ReactNode
  /** 导航上方的附加内容，例如返回入口 */
  navTop?: ReactNode
  children: ReactNode
}

export function AppFrame({ homeHref, caption, groups, loadingNav = false, user, userDetail, onSignOut, breadcrumb, tone, actions, navTop, children }: Props) {
  const [open, setOpen] = useState(false)
  const sidebar = (onNavigate?: () => void) => <>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2">
      {navTop && <div className="mb-3" onClick={onNavigate}>{navTop}</div>}
      <nav aria-label="主导航" className="space-y-5">{loadingNav ? <NavigationSkeleton/> : groups.map((group) => <div key={group.label}>
        <p className="mb-1 px-3 text-2xs font-medium text-muted-foreground">{group.label}</p>
        <ul className="space-y-0.5">{group.items.map((item) => <li key={item.href}><NavLink item={item} onNavigate={onNavigate}/></li>)}</ul>
      </div>)}</nav>
    </div>
    <div className="space-y-3 border-t border-border/70 p-3">
      <ThemeSwitch/>
      <div className="flex items-center gap-3 px-1"><Avatar user={user}/><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{user?.name || '正在读取账户'}</p><p className="truncate text-2xs text-muted-foreground">{userDetail}</p></div>{user && <button type="button" onClick={onSignOut} aria-label="退出登录" title="退出登录" className="btn btn-ghost btn-icon shrink-0"><LogOut size={16} aria-hidden/></button>}</div>
      <div className="flex gap-4 px-1 text-2xs text-muted-foreground"><Link href="/privacy" className="hover:text-foreground">隐私政策</Link><Link href="/terms" className="hover:text-foreground">服务条款</Link></div>
    </div>
  </>

  return <div data-tone={tone} className="min-h-dvh">
    <a href="#main-content" className="sr-only z-50 rounded-lg bg-card px-4 py-2 text-sm focus:not-sr-only focus:fixed focus:left-4 focus:top-4">跳到主要内容</a>
    <aside className="glass fixed! inset-y-3 left-3 z-20 hidden w-64 flex-col rounded-3xl lg:flex">
      <div className="px-4 pb-2 pt-5"><Brand href={homeHref} caption={caption}/></div>
      {sidebar()}
    </aside>

    <div className="lg:pl-[17.5rem]">
      <div className="glass sticky! top-3 z-10 mx-3 mt-3 flex min-h-14 items-center gap-3 rounded-3xl px-3 sm:px-4 lg:mx-8">
        <Dialog.Root open={open} onOpenChange={setOpen}>
          <Dialog.Trigger className="btn btn-ghost btn-icon shrink-0 lg:hidden" aria-label="打开导航"><Menu size={18} aria-hidden/></Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-40 bg-overlay transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 lg:hidden"/>
            <Dialog.Popup className="glass glass-strong fixed! inset-y-3 left-3 z-50 flex w-[min(20rem,calc(100vw-1.5rem))] flex-col rounded-3xl transition-[translate,opacity] duration-200 ease-(--ease) outline-none data-ending-style:-translate-x-6 data-ending-style:opacity-0 data-ending-style:duration-100 data-starting-style:-translate-x-6 data-starting-style:opacity-0 lg:hidden">
              <Dialog.Title className="sr-only">导航菜单</Dialog.Title>
              <div className="flex items-center justify-between px-4 pb-2 pt-4"><Brand href={homeHref} caption={caption} onNavigate={() => setOpen(false)}/><Dialog.Close className="btn btn-ghost btn-icon" aria-label="关闭导航"><X size={18} aria-hidden/></Dialog.Close></div>
              {sidebar(() => setOpen(false))}
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
        <p className="min-w-0 flex-1 truncate text-sm font-medium text-muted-foreground">{breadcrumb}</p>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-[84rem] px-4 pb-16 pt-6 outline-none sm:px-6 lg:px-8 lg:pt-8">{children}</main>
    </div>
  </div>
}

function NavLink({ item, onNavigate }: { item: FrameNavItem; onNavigate?: () => void }) {
  const Icon = item.icon
  return <Link href={item.href} onClick={onNavigate} data-tone={item.tone} aria-current={item.current ? 'page' : undefined} className={`flex min-h-10 items-center gap-3 rounded-xl px-2 text-sm transition-colors pointer-coarse:min-h-11 ${item.current ? 'bg-tone-soft font-medium text-tone' : 'text-foreground/85 hover:bg-foreground/5 hover:text-foreground'}`}>
    <span className={`grid size-7 shrink-0 place-items-center rounded-lg text-tone ${item.current ? 'bg-card' : 'bg-tone-soft'}`}><Icon size={15} strokeWidth={2} aria-hidden/></span><span className="truncate">{item.label}</span>
  </Link>
}

export function BrandMark() { return <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground"><Zap size={17} fill="currentColor" aria-hidden/></span> }
function Brand({ href, caption, onNavigate }: { href: string; caption: string; onNavigate?: () => void }) { return <Link href={href} onClick={onNavigate} className="flex items-center gap-3 rounded-xl"><BrandMark/><span><span className="block font-semibold leading-5">AccessHub</span><span className="block text-2xs text-muted-foreground">{caption}</span></span></Link> }
function Avatar({ user }: { user: FrameUser | null }) { return <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-xl bg-rose-soft text-sm font-semibold text-rose">{user?.image ? <img src={user.image} alt="" className="size-full object-cover"/> : user?.name?.slice(0, 1).toUpperCase() || '?'}</span> }
function NavigationSkeleton() { return <div aria-hidden className="space-y-5">{[1, 3, 4].map((count, index) => <div key={index}><span className="mb-2 ml-3 block h-3 w-16 animate-pulse rounded bg-muted"/><div className="space-y-1">{Array.from({ length: count }).map((_, item) => <span key={item} className="block h-10 animate-pulse rounded-xl bg-muted/70"/>)}</div></div>)}</div> }
