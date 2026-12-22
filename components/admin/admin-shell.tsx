'use client'

import { usePathname } from 'next/navigation'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { requestWorkspaceRefresh } from '@/components/access-hub/workspace-data'
import { AppFrame, type FrameUser } from '@/components/shell/app-frame'
import { WorkspaceSwitch } from '@/components/shell/workspace-switch'
import { signOutDestination } from '@/lib/auth-client'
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
  >{children}</AppFrame>
}
