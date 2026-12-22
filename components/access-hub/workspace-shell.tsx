'use client'

import { RefreshCw } from 'lucide-react'
import { AppFrame } from '@/components/shell/app-frame'
import { PageHeading } from '@/components/shell/page-heading'
import { WorkspaceSwitch } from '@/components/shell/workspace-switch'
import type { DashboardData } from './types'
import type { WorkspaceRoute } from './workspace-navigation'
import { activeWorkspaceItem, workspaceNavGroups, workspaceRouteMeta } from './workspace-navigation'

type Props = {
  route: WorkspaceRoute
  user: DashboardData['user']
  isAdmin: boolean
  initializing: boolean
  loading: boolean
  error: string
  onRefresh: () => void
  onSignOut: () => void
  children: React.ReactNode
}

export function WorkspaceShell({ route, user, isAdmin, initializing, loading, error, onRefresh, onSignOut, children }: Props) {
  const meta = workspaceRouteMeta[route]
  const activeItem = activeWorkspaceItem(route)
  const groups = workspaceNavGroups.map((group) => ({ label: group.label, items: group.items.map((item) => ({ ...item, current: item.active.includes(route) })) }))

  return <AppFrame
    homeHref="/dashboard"
    caption="个人空间"
    navTop={isAdmin ? <WorkspaceSwitch current="personal"/> : undefined}
    groups={groups}
    loadingNav={initializing}
    user={user}
    userDetail={user ? isAdmin ? '管理员' : '个人账户' : '正在验证身份'}
    onSignOut={onSignOut}
    breadcrumb={meta.eyebrow}
    tone={activeItem?.tone ?? 'jade'}
    actions={<button type="button" onClick={onRefresh} disabled={loading} aria-label="刷新数据" title="刷新数据" className="btn btn-ghost btn-icon"><RefreshCw size={16} aria-hidden className={loading ? 'animate-spin' : ''}/></button>}
  >
    <PageHeading title={meta.title} description={meta.description} icon={activeItem?.icon}/>
    {error && <div role="alert" className="mb-6 flex flex-col gap-3 rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger sm:flex-row sm:items-center"><p className="flex-1">{error}</p><button type="button" onClick={onRefresh} className="btn btn-danger-quiet">重试</button></div>}
    {children}
  </AppFrame>
}

export function WorkspaceSkeleton() { return <div role="status"><span className="sr-only">正在加载工作区</span><div className="grid grid-cols-1 animate-pulse gap-4 sm:grid-cols-2 xl:grid-cols-4">{[1, 2, 3, 4].map((item) => <div key={item} className="soft-card h-32"/>)}</div><div className="mt-6 grid grid-cols-1 animate-pulse gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,.6fr)]"><div className="soft-card h-80"/><div className="soft-card h-80"/></div></div> }
