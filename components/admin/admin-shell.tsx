'use client'

import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { RefreshCw, ShieldCheck, X } from 'lucide-react'
import { requestWorkspaceRefresh } from '@/components/access-hub/workspace-data'
import { AppFrame, type FrameUser } from '@/components/shell/app-frame'
import { WorkspaceSwitch } from '@/components/shell/workspace-switch'
import { signOutDestination } from '@/lib/auth-client'
import { takeConfirmedReturn } from './hooks'
import { activeAdminItem, adminNavGroups } from './navigation'

/** 后台外框，在后台各页面之间切换时保持不动。 */
export function AdminShell({ user, children }: { user: FrameUser; children: ReactNode }) {
  const active = activeAdminItem(usePathname())
  const [turns, setTurns] = useState(0)
  return <AppFrame
    homeHref="/admin"
    caption="管理后台"
    navTop={<WorkspaceSwitch current="admin"/>}
    groups={adminNavGroups.map((group) => ({ label: group.label, items: group.items.map((item) => ({ ...item, current: item === active })) }))}
    user={user}
    userDetail="管理员"
    onSignOut={() => void signOutDestination().then((destination) => window.location.assign(destination))}
    breadcrumb="管理后台"
    tone={active?.tone ?? 'jade'}
    actions={<button type="button" onClick={() => { setTurns((value) => value + 1); requestWorkspaceRefresh() }} aria-label="刷新数据" title="刷新数据" className="btn btn-ghost btn-icon"><RefreshCw size={16} aria-hidden style={{ rotate: `${turns * 360}deg` }} className="transition-[rotate] duration-500"/></button>}
  ><ConfirmedReturn/>{children}</AppFrame>
}

/** 身份确认是整页跳转，回来后之前的操作并没有执行，要告诉管理员再点一次。 */
function ConfirmedReturn() {
  const pathname = usePathname()
  const [shownOn, setShownOn] = useState<string | null>(null)
  useEffect(() => { if (takeConfirmedReturn()) setShownOn(window.location.pathname) }, [])
  if (shownOn !== pathname) return null
  return <div role="status" className="mb-5 flex items-start gap-2.5 rounded-xl bg-aqua-soft px-4 py-3 text-sm text-aqua"><ShieldCheck size={16} aria-hidden className="mt-0.5 shrink-0"/><p className="min-w-0 flex-1">刚才的操作还没有执行。确认身份后，请再点一次刚才的按钮。</p><button type="button" onClick={() => setShownOn(null)} aria-label="关闭提示" className="-my-1 -mr-1 grid size-8 shrink-0 place-items-center rounded-lg pointer-coarse:size-11"><X size={15} aria-hidden/></button></div>
}
