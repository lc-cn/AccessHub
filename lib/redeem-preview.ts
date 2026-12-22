import { and, eq } from 'drizzle-orm'
import type { db as Database } from '@/lib/db'
import { account, projects, redeemCodes, skus, subscriptionPlans, user } from '@/lib/db/schema'
import { planLabel } from '@/lib/plan-tier'
import { PROFILEHUB_PROVIDER_ID } from '@/lib/profilehub-oauth'

export type RedeemPreview = {
  code: string
  kind: 'plan' | 'credits' | 'external'
  title: string
  projectName: string | null
  credits: number | null
  durationValue: number
  durationUnit: string
  account: { id: string; name: string; email: string }
}

/** The confirmation names an account, and another tab may have signed in with a different one since. Clients that send no account are not checked. */
export const accountChanged = (confirmed: unknown, userId: string) => confirmed !== undefined && confirmed !== userId

type Refusal = { status: 404 | 409; error: string; code: string }

/** Shows what a code gives and to whom, without using it. Redeeming checks everything again. */
export async function previewRedeemCode(db: Pick<typeof Database, 'select'>, input: { code: string; userId: string; now?: Date }): Promise<{ ok: true; value: RedeemPreview } | ({ ok: false } & Refusal)> {
  const now = input.now ?? new Date()
  const refuse = (status: Refusal['status'], code: string, error: string) => ({ ok: false as const, status, code, error })
  const [item] = await db.select({
    kind: redeemCodes.kind, credits: redeemCodes.credits, durationValue: redeemCodes.durationValue, durationUnit: redeemCodes.durationUnit,
    expiresAt: redeemCodes.expiresAt, redeemedAt: redeemCodes.redeemedAt, redeemedBy: redeemCodes.redeemedBy, projectId: redeemCodes.projectId,
    skuName: skus.name, planName: subscriptionPlans.name, planProjectId: subscriptionPlans.projectId,
  }).from(redeemCodes).leftJoin(subscriptionPlans, eq(subscriptionPlans.id, redeemCodes.planId)).leftJoin(skus, eq(skus.id, redeemCodes.skuId)).where(eq(redeemCodes.code, input.code)).limit(1)
  if (!item) return refuse(404, 'code_not_found', '没有找到这个兑换码。请检查是否有输错或漏掉的字符。')
  if (item.redeemedAt) return item.redeemedBy === input.userId
    ? refuse(409, 'redeemed_by_you', '你已经兑换过这个兑换码，不需要再兑换。')
    : refuse(409, 'code_redeemed', '这个兑换码已经被其他账号使用。如果是你自己兑换的，请换用当时的账号查看。')
  if (item.expiresAt && item.expiresAt <= now) return refuse(409, 'code_expired', '这个兑换码已经过期，请联系卖家。')

  const projectId = item.projectId ?? item.planProjectId
  const [[project], [owner], [identity]] = await Promise.all([
    projectId ? db.select({ name: projects.name, enabled: projects.enabled }).from(projects).where(eq(projects.id, projectId)).limit(1) : Promise.resolve([]),
    db.select({ name: user.name, email: user.email }).from(user).where(eq(user.id, input.userId)).limit(1),
    db.select({ id: account.id }).from(account).where(and(eq(account.userId, input.userId), eq(account.providerId, PROFILEHUB_PROVIDER_ID))).limit(1),
  ])
  if (item.kind === 'external') {
    if (!project?.enabled) return refuse(409, 'project_disabled', '对应项目暂停服务，暂时不能兑换。兑换码没有被使用，请稍后再试。')
    if (!identity) return refuse(409, 'profilehub_not_linked', '此商品需要关联 ProfileHub 账号，请用 ProfileHub 重新登录后再兑换。')
  }
  const title = item.kind === 'credits' ? `${(item.credits ?? 0).toLocaleString('zh-CN')} Credits`
    : item.kind === 'external' ? [project!.name, item.skuName].filter(Boolean).join(' · ')
      : item.planName ? planLabel(item.planName, project?.name) : '订阅计划'
  return { ok: true, value: {
    code: input.code, kind: item.kind as RedeemPreview['kind'], title, projectName: project?.name ?? null, credits: item.credits,
    durationValue: item.durationValue, durationUnit: item.durationUnit, account: { id: input.userId, name: owner?.name ?? '', email: owner?.email ?? '' },
  } }
}
