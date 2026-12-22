import Link from 'next/link'
import { Activity, ArrowRight, Check, Clock3, Coins, Copy, ExternalLink, Settings2, Ticket, Users } from 'lucide-react'
import { ProfileHubLinkNotice } from '@/components/account/profilehub-link-notice'
import type { Tone } from '@/components/shell/page-heading'
import type { DashboardData, DashboardPlan, HeldProjectPlan } from './types'
import { groupPlansByScope, planAction, planLabel, type PlanAction } from '@/lib/plan-tier'

type Props = {
  dashboard: DashboardData | null
  loading: boolean
  copied: boolean
  onCopyId: () => void
  onNavigate: (view: '兑换码' | '订阅计划') => void
}

export function Overview({ dashboard, loading, copied, onCopyId, onNavigate }: Props) {
  const user = dashboard?.user
  const plan = dashboard?.currentPlan
  const usage = dashboard?.usage ?? { daily: 0, weekly: 0, monthly: 0 }
  const projectPlans = dashboard?.projectPlans ?? []
  const planGroups = groupPlansByScope(dashboard?.plans ?? [])
  const scoped = planGroups.some((group) => group.projectId !== null)
  const registrationDate = user?.createdAt ? new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long' }).format(new Date(user.createdAt)) : '—'
  const expiresAt = plan?.expiresAt ? new Intl.DateTimeFormat('zh-CN').format(new Date(plan.expiresAt)) : '长期有效'

  return <div className="space-y-7">
    {dashboard?.profileHubLinkRequired && <ProfileHubLinkNotice/>}
    <section className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      <Metric tone="jade" icon={<Users size={18}/>} label="当前订阅计划" value={loading ? '读取中…' : plan?.planName || '—'} detail={plan ? expiresAt : '正在读取策略'}/>
      <Metric tone="coral" icon={<Activity size={18}/>} label="今日 API 调用" value={loading ? '—' : usage.daily.toLocaleString()} detail={limitLabel(plan?.dailyLimit, '每日')}/>
      <Metric tone="amber" icon={<Ticket size={18}/>} label="有效兑换权益" value={loading ? '—' : String(dashboard?.activeBenefits ?? 0)} detail="当前仍在有效期内"/>
      <Metric tone="moss" icon={<Coins size={18}/>} label="可用 credits" value={loading ? '—' : (dashboard?.creditsRemaining ?? 0).toLocaleString()} detail="基础周期配额耗尽后抵扣"/>
    </section>

    <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1.25fr_.75fr]">
      <article className="soft-card p-6 sm:p-7">
        <div className="flex items-end justify-between gap-4"><div><p className="text-xs font-medium text-tone">用量周期</p><h3 className="mt-1 text-lg font-semibold">配额使用进度</h3><p className="mt-1 text-xs text-muted-foreground">周期按 UTC 自然日、周一和每月一日重置。</p></div><Clock3 size={18} className="text-muted-foreground"/></div>
        <div className="mt-7 space-y-6"><UsageBar label="今日" used={usage.daily} limit={plan?.dailyLimit}/><UsageBar label="本周" used={usage.weekly} limit={plan?.weeklyLimit}/><UsageBar label="本月" used={usage.monthly} limit={plan?.monthlyLimit}/></div>{plan && plan.bonusPercent > 0 && <p className="mt-4 text-2xs text-muted-foreground">额度已包含同时订阅加成 +{plan.bonusPercent}%</p>}
        <div className="mt-7 flex items-center justify-between rounded-xl bg-muted/60 px-4 py-3"><span><span className="block text-xs font-medium text-foreground/80">瞬时访问频率</span><span className="mt-0.5 block text-2xs text-muted-foreground">滚动 60 秒窗口</span></span><strong className="text-sm tabular-nums text-primary">{quotaText(plan?.rateLimit)} 次/分钟</strong></div>
        {dashboard?.defaultPlan && dashboard.defaultPlan.planId !== plan?.planId && <div className="mt-3 rounded-xl border border-primary/40 bg-primary-soft px-4 py-3"><p className="text-xs font-medium text-tone">已包含 {dashboard.defaultPlan.planName} 兜底额度</p><p className="mt-1 text-2xs text-muted-foreground">当前计划任一周期耗尽后自动启用；今日已用 {(dashboard.defaultUsage?.daily ?? 0).toLocaleString()} / {quotaText(dashboard.defaultPlan.dailyLimit)}。</p></div>}
      </article>

      <article className="dark deep-card p-6 text-white sm:p-7">
        <p className="text-xs font-medium text-muted-foreground">升级权益</p><h3 className="mt-2 text-xl font-semibold tracking-tight">需要更多 API 配额？</h3><p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">选择对应 Plan 完成购买，系统会把专属兑换码发送到你的爱发电私信。</p>
        <div className="mt-7 space-y-2"><UpgradeAction afdian={dashboard?.afdian} onNavigate={() => onNavigate('兑换码')}/>{user?.role === 'admin' && <QuickAction label="配置订阅计划策略" onClick={() => onNavigate('订阅计划')}/>}</div>
      </article>
    </section>

    {projectPlans.length > 0 && <section><div className="mb-4"><p className="text-xs font-medium text-tone">项目计划</p><h3 className="mt-1 text-lg font-semibold">已订阅的项目计划</h3><p className="mt-1 text-xs text-muted-foreground">只用于对应项目的服务，并先于共享计划使用。</p></div><div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">{projectPlans.map((item) => <ProjectPlan key={item.planId} plan={item}/>)}</div></section>}

    <section><div className="mb-4"><p className="text-xs font-medium text-tone">权益阶梯</p><h3 className="mt-1 text-lg font-semibold">各订阅计划配额</h3><p className="mt-1 text-xs text-muted-foreground">默认计划始终包含；仅可购买比当前等级更高的计划。{scoped && '各项目的计划与共享计划分别比较。'}</p></div><div className="space-y-6">{planGroups.map((group) => {
      const included = group.plans.find((item) => item.isDefault)
      const held = (group.projectId === null ? plan : projectPlans.find((item) => item.projectId === group.projectId)) ?? (included && { planId: included.id, rank: included.rank })
      return <div key={group.projectId ?? 'shared'}>{scoped && <h4 className="mb-3 text-sm font-medium text-foreground/80">{group.projectName ?? '共享计划'}</h4>}<div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">{group.plans.map((item) => <PlanTier key={item.id} plan={item} action={planAction(item, held)} onRedeem={() => onNavigate('兑换码')}/>)}</div></div>
    })}</div></section>

    <section className="soft-card p-6 sm:p-7">
      <div className="flex items-start justify-between gap-4"><div><p className="text-xs font-medium text-muted-foreground">账户身份</p><h3 className="mt-1 text-lg font-semibold">调用凭据归属</h3></div><Link href="/account" className="flex items-center gap-1.5 rounded-lg bg-muted px-2.5 py-1.5 text-2xs font-medium text-muted-foreground transition hover:bg-primary-soft hover:text-primary-soft-foreground"><Settings2 size={12}/>管理账户</Link></div>
      <div className="mt-6 flex items-center justify-between gap-3 rounded-xl bg-muted/60 px-4 py-3.5"><code className="min-w-0 truncate text-sm text-foreground/80">{user?.id || '正在读取身份 ID'}</code><button onClick={onCopyId} disabled={!user} className="flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-primary transition hover:bg-card active:translate-y-px disabled:text-muted-foreground">{copied ? <Check size={14}/> : <Copy size={14}/>} {copied ? '已复制' : '复制'}</button></div>
      <dl className="mt-7 grid grid-cols-2 gap-x-6 gap-y-5 border-t border-border pt-6 sm:grid-cols-4"><Info label="爱发电" value={dashboard?.afdian?.linked ? '已绑定 · 可登录' : dashboard?.afdian?.oauthConfigured ? '可绑定登录' : '等待 OAuth 开通'}/><Info label="注册时间" value={registrationDate}/><Info label="当前计划" value={plan?.planName || '—'}/><Info label="计划有效期" value={plan ? expiresAt : '—'}/></dl>
    </section>
  </div>
}

function Metric({ tone, icon, label, value, detail }: { tone: Tone; icon: React.ReactNode; label: string; value: string; detail: string }) { return <article data-tone={tone} className="soft-card p-5"><div className="flex items-center justify-between"><span className="grid size-9 place-items-center rounded-xl bg-tone-soft text-tone">{icon}</span></div><p className="mt-5 text-xs text-muted-foreground">{label}</p><p className="mt-1 truncate text-2xl font-semibold tracking-tight tabular-nums">{value}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p></article> }

function UsageBar({ label, used, limit }: { label: string; used: number; limit: number | null | undefined }) {
  const limited = limit != null && limit !== -1
  const percentage = limited ? Math.min(100, Math.round(used / limit * 100)) : 0
  return <div><div className="mb-2 flex items-baseline justify-between"><span className="text-xs font-medium text-foreground/80">{label}</span><span className="font-mono text-xs text-muted-foreground"><strong className="font-semibold text-foreground">{used.toLocaleString()}</strong> / {quotaText(limit)}</span></div><div className="h-2 overflow-hidden rounded-full bg-muted"><div className={`h-full rounded-full transition-[width] duration-500 ${percentage >= 90 ? 'bg-danger' : percentage >= 70 ? 'bg-warning' : 'bg-primary'}`} style={{ width: limited ? `${percentage}%` : '0%' }}/></div></div>
}

function ProjectPlan({ plan }: { plan: HeldProjectPlan }) {
  return <article className="soft-card p-5"><h4 className="font-semibold">{planLabel(plan.planName, plan.projectName)}</h4><p className="mt-1 text-xs text-muted-foreground">{plan.expiresAt ? `${new Intl.DateTimeFormat('zh-CN').format(new Date(plan.expiresAt))} 到期` : '长期有效'} · {quotaText(plan.rateLimit)} 次/分钟</p>{plan.bonusPercent > 0 && <p className="mt-1 text-2xs text-muted-foreground">额度已包含同时订阅加成 +{plan.bonusPercent}%</p>}<div className="mt-5 space-y-4"><UsageBar label="今日" used={plan.usage.daily} limit={plan.dailyLimit}/><UsageBar label="本周" used={plan.usage.weekly} limit={plan.weeklyLimit}/><UsageBar label="本月" used={plan.usage.monthly} limit={plan.monthlyLimit}/></div></article>
}

function PlanTier({ plan, action, onRedeem }: { plan: DashboardPlan; action: PlanAction; onRedeem: () => void }) {
  const active = action === 'upgrade'
  const label = { included: '已包含', current: '当前计划', downgrade: '低阶计划', upgrade: '升级' }[action]
  return <article className={`rounded-2xl p-5 ${action === 'current' ? 'bg-primary-soft ring-1 ring-primary/40' : 'bg-card'}`}><div className="flex items-start justify-between"><div><h4 className="font-semibold">{plan.name}</h4><p className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">{plan.description || '适用于不同规模的 API 调用。'}</p></div><span className={`rounded-md px-2 py-1 text-2xs font-medium ${action === 'current' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>{label}</span></div><dl className="mt-5 grid grid-cols-2 gap-3 text-xs"><Quota label="分钟" value={plan.rateLimit}/><Quota label="每日" value={plan.dailyLimit}/><Quota label="每周" value={plan.weeklyLimit}/><Quota label="每月" value={plan.monthlyLimit}/></dl>{active ? (plan.purchaseUrl ? <a href={plan.purchaseUrl} target="_blank" rel="noreferrer" className="mt-5 flex items-center gap-1.5 text-xs font-medium text-primary transition hover:gap-2.5">购买并升级 <ExternalLink size={13}/></a> : <button onClick={onRedeem} className="mt-5 flex items-center gap-1.5 text-xs font-medium text-primary transition hover:gap-2.5">使用兑换码升级 <ArrowRight size={13}/></button>) : <p className="mt-5 text-xs font-medium text-muted-foreground">{action === 'downgrade' ? '当前计划已包含更多额度' : label}</p>}</article>
}
function Quota({ label, value }: { label: string; value: number | null }) { return <div><dt className="text-2xs text-muted-foreground">{label}</dt><dd className="mt-0.5 font-mono font-medium text-foreground/80">{quotaText(value)}</dd></div> }
function quotaText(value: number | null | undefined) { return value == null || value === -1 ? '不限' : value.toLocaleString() }
function limitLabel(limit: number | null | undefined, period: string) { return limit == null || limit === -1 ? `${period}不限额` : `${period}上限 ${limit.toLocaleString()}` }
function Info({ label, value }: { label: string; value: string }) { return <div><dt className="text-2xs text-muted-foreground">{label}</dt><dd className="mt-1 truncate text-sm font-medium text-foreground/80">{value}</dd></div> }
function UpgradeAction({ afdian, onNavigate }: { afdian?: DashboardData['afdian']; onNavigate: () => void }) { return process.env.NEXT_PUBLIC_AFDIAN_URL ? <a href="/api/afadian/purchase" className="btn btn-primary min-h-11 w-full justify-between">{afdian?.linked ? '前往爱发电购买权益' : afdian?.oauthConfigured ? '绑定爱发电并购买' : '前往爱发电获取兑换码'}<ExternalLink size={15}/></a> : <QuickAction label="前往兑换权益" onClick={onNavigate}/> }
function QuickAction({ label, onClick }: { label: string; onClick: () => void }) { return <button onClick={onClick} className="flex w-full items-center justify-between rounded-xl bg-foreground/10 px-4 py-3 text-left text-sm transition hover:bg-foreground/10 active:translate-y-px">{label}<ArrowRight size={15} className="text-muted-foreground"/></button> }
