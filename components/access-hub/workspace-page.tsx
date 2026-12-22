'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import { ApiKeyManagement } from './api-key-management'
import { ServiceCatalog } from './service-catalog'
import { Overview } from './overview'
import { RedeemPage } from './redeem-page'
import type { DashboardData } from './types'
import { requestWorkspaceRefresh, useWorkspaceData } from './workspace-data'
import { type WorkspaceRoute, workspaceRouteMeta } from './workspace-navigation'
import { WorkspaceShell, WorkspaceSkeleton } from './workspace-shell'
import { signOutDestination } from '@/lib/auth-client'
import { requestJson } from '@/lib/http-client'
import { keepRedeemCode } from '@/lib/pending-redeem-code'
import { codeFromFragment } from '@/lib/redeem-code'

type Props = { route: WorkspaceRoute; resourceId?: string }

export function WorkspacePage({ route, resourceId }: Props) {
  const router = useRouter()
  const { dashboard, setDashboard, dashboardError, setDashboardError, loading, setLoading, clear } = useWorkspaceData()
  const [copied, setCopied] = useState(false)
  const loadDashboard = useCallback(async () => {
    setLoading(true); setDashboardError('')
    try { setDashboard(await requestJson<DashboardData>('/api/dashboard', { cache: 'no-store' })) }
    catch (error) {
      if (error instanceof Error && 'status' in error && error.status === 401) { 
        clear()
        if (route === 'redeem') keepRedeemCode(codeFromFragment(window.location.hash))
        return router.replace(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`)
      }
      setDashboardError(error instanceof Error ? error.message : '暂时无法读取账户数据')
    } finally { setLoading(false) }
  }, [clear, route, router, setDashboard, setDashboardError, setLoading])
  useEffect(() => { void loadDashboard() }, [loadDashboard])
  const user = dashboard?.user ?? null
  const isAdmin = user?.role === 'admin'
  const meta = workspaceRouteMeta[route]
  const initializing = loading && !dashboard
  useEffect(() => { document.title = `${meta.title} · AccessHub` }, [meta])
  const signOut = async () => { const destination = await signOutDestination(); clear(); window.location.assign(destination) }
  const refreshWorkspace = () => { requestWorkspaceRefresh(); void loadDashboard() }
  const copyId = async () => { if (!user?.id) return; await navigator.clipboard?.writeText(user.id); setCopied(true); setTimeout(() => setCopied(false), 1600) }
  return <WorkspaceShell route={route} user={user} isAdmin={isAdmin} initializing={initializing} loading={loading} error={dashboardError} onRefresh={refreshWorkspace} onSignOut={() => void signOut()}>
    {initializing ? <WorkspaceSkeleton/> : <RouteContent route={route} resourceId={resourceId} dashboard={dashboard} loading={loading} copied={copied} refresh={loadDashboard} copyId={copyId} router={router}/>}
  </WorkspaceShell>
}

function RouteContent({ route, resourceId, dashboard, loading, copied, refresh, copyId, router }: { route: WorkspaceRoute; resourceId?: string; dashboard: DashboardData | null; loading: boolean; copied: boolean; refresh: () => Promise<void>; copyId: () => Promise<void>; router: ReturnType<typeof useRouter> }) {
  if (route === 'dashboard') return <Overview dashboard={dashboard} loading={loading} copied={copied} onCopyId={() => void copyId()} onNavigate={(view) => router.push(view === '兑换码' ? '/redeem-codes' : '/admin/plans')}/>
  if (route === 'api-keys') return <ApiKeyManagement/>
  if (route === 'redeem') return <RedeemPage onChanged={refresh}/>
  return <ServiceCatalog mode={route === 'catalog' ? 'list' : route === 'catalog-service' ? 'service' : 'api'} resourceId={resourceId}/>
}
