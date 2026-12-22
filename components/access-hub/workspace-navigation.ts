import type { LucideIcon } from 'lucide-react'
import type { Tone } from '@/components/shell/page-heading'
import { KeyRound, LayoutDashboard, Ticket, UserRound, Waypoints } from 'lucide-react'

export type WorkspaceRoute = 'dashboard' | 'api-keys' | 'redeem' | 'catalog' | 'catalog-service' | 'catalog-api'

export type WorkspaceNavItem = {
  label: string
  description: string
  href: string
  active: WorkspaceRoute[]
  icon: LucideIcon
  /** 分区色，含义见 docs/ui-guidelines.md */
  tone: Tone
}

export type WorkspaceNavGroup = {
  label: string
  items: WorkspaceNavItem[]
}

export const workspaceNavGroups: WorkspaceNavGroup[] = [
  {
    label: '我的空间',
    items: [
      { label: '概览', description: '权益、用量与升级', href: '/dashboard', active: ['dashboard'], icon: LayoutDashboard, tone: 'jade' },
      { label: '服务中心', description: '浏览并测试可用 API', href: '/services', active: ['catalog', 'catalog-service', 'catalog-api'], icon: Waypoints, tone: 'aqua' },
      { label: 'API Keys', description: '管理程序调用凭据', href: '/api-keys', active: ['api-keys'], icon: KeyRound, tone: 'aqua' },
      { label: '兑换权益', description: '使用兑换码', href: '/redeem-codes', active: ['redeem'], icon: Ticket, tone: 'amber' },
      { label: '个人中心', description: '账户、安全与订单', href: '/account', active: [], icon: UserRound, tone: 'rose' },
    ],
  },
]

export const workspaceRouteMeta: Record<WorkspaceRoute, { eyebrow: string; title: string; description: string }> = {
  dashboard: { eyebrow: '我的空间', title: '概览', description: '查看账户、访问权益与今天的 API 使用情况。' },
  'api-keys': { eyebrow: '我的空间 / 开发者', title: 'API Keys', description: '为服务端、脚本或 CI 创建和管理程序调用凭据。' },
  redeem: { eyebrow: '我的空间 / 权益', title: '兑换权益', description: '输入兑换码，确认内容和账号后加入当前账户。' },
  catalog: { eyebrow: '服务中心', title: '可用服务', description: '浏览当前账户可以通过 AccessHub 网关调用的真实 API 服务。' },
  'catalog-service': { eyebrow: '服务中心 / 服务', title: '服务详情', description: '查看服务能力及其公开 API 端点。' },
  'catalog-api': { eyebrow: '服务中心 / API', title: 'API 详情', description: '查看请求契约、计费次数并发起一次测试调用。' },
}

export function activeWorkspaceItem(route: WorkspaceRoute) {
  return workspaceNavGroups.flatMap((group) => group.items).find((item) => item.active.includes(route))
}
