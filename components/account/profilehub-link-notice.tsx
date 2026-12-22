import Link from 'next/link'
import { Link2 } from 'lucide-react'

/** 提醒还没有关联 ProfileHub 的用户完成关联。 */
export function ProfileHubLinkNotice() {
  return <section aria-label="绑定 ProfileHub" className="flex flex-col gap-4 rounded-2xl border border-warning/30 bg-warning-soft p-5 sm:flex-row sm:items-center">
    <div className="min-w-0 flex-1"><h3 className="text-sm font-semibold text-foreground">请绑定 ProfileHub</h3><p className="mt-1 text-xs leading-5 text-foreground/80 text-pretty">登录方式正在统一到 ProfileHub。绑定后仍是这个账户，权益、订单和 API Key 都不变。</p></div>
    <Link href="/account/connections" className="btn btn-primary shrink-0"><Link2 size={14} aria-hidden/>去绑定</Link>
  </section>
}
