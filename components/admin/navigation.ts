import { AppWindow, BarChart3, Boxes, Gem, History, LayoutDashboard, ReceiptText, Users, Waypoints, type LucideIcon } from 'lucide-react'
import type { Tone } from '@/components/shell/page-heading'

export type AdminNavItem = { href: string; label: string; icon: LucideIcon; tone: Tone; /** 属于这一项、但地址不在它下面的页面 */ also?: string[] }
export type AdminNavGroup = { label: string; items: AdminNavItem[] }

/** 菜单名就是页面标题。从属的东西放在所属对象的标签页里，不单独占一项。 */
export const adminNavGroups: AdminNavGroup[] = [
  { label: '运营', items: [
    { href: '/admin', label: '概览', icon: LayoutDashboard, tone: 'jade' },
    { href: '/admin/usage', label: '用量统计', icon: BarChart3, tone: 'coral' },
  ] },
  { label: '客户与交易', items: [
    { href: '/admin/users', label: '用户', icon: Users, tone: 'rose' },
    { href: '/admin/orders', label: '订单', icon: ReceiptText, tone: 'amber' },
  ] },
  { label: '商品与权益', items: [
    { href: '/admin/plans', label: '订阅计划', icon: Gem, tone: 'amber', also: ['/admin/permissions'] },
    { href: '/admin/skus', label: '商品', icon: Boxes, tone: 'amber', also: ['/admin/afdian/mappings'] },
  ] },
  { label: '接入与系统', items: [
    { href: '/admin/services', label: '服务', icon: Waypoints, tone: 'aqua' },
    { href: '/admin/projects', label: '项目', icon: AppWindow, tone: 'aqua' },
    { href: '/admin/logs', label: '运行记录', icon: History, tone: 'moss' },
  ] },
]

const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`)
export function activeAdminItem(pathname: string) {
  return adminNavGroups.flatMap((group) => group.items).find((item) => item.href === '/admin' ? pathname === '/admin' : [item.href, ...item.also ?? []].some((base) => under(pathname, base)))
}
