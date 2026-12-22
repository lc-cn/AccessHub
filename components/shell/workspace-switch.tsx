import Link from 'next/link'

const workspaces = [{ key: 'admin', href: '/admin', label: '管理后台' }, { key: 'personal', href: '/dashboard', label: '个人空间' }] as const

/** 管理员在后台和个人空间之间切换，两边的菜单互不混排。 */
export function WorkspaceSwitch({ current }: { current: 'admin' | 'personal' }) {
  return <nav aria-label="切换工作区" className="grid grid-cols-2 gap-1 rounded-xl bg-foreground/5 p-1">{workspaces.map((item) => <Link key={item.key} href={item.href} aria-current={item.key === current ? 'true' : undefined} className={`grid min-h-9 place-items-center rounded-lg text-sm transition-colors pointer-coarse:min-h-11 ${item.key === current ? 'bg-card font-medium text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>{item.label}</Link>)}</nav>
}
