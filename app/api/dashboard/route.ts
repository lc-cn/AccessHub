import { NextResponse } from 'next/server'
import { and, count, desc, eq, gt, gte, isNull, lte, or, sql } from 'drizzle-orm'
import { headers } from 'next/headers'
import { shownRole } from '@/lib/admin-role'
import { auth } from '@/lib/auth'
import { withRequestDatabase } from '@/lib/db'
import { account, apiUsage, creditGrants, planEntitlements, projects, providerOfferMappings, skus, subscriptionPlans, user } from '@/lib/db/schema'
import { AFDIAN_PROVIDER_ID, isAfdianOAuthConfigured } from '@/lib/afdian-oauth'
import { afdianCheckoutUrl } from '@/lib/afdian-commerce'
import { getProfileHubOAuthConfig, PROFILEHUB_PROVIDER_ID } from '@/lib/profilehub-oauth'
import { readDefaultPlans, readHeldPlans } from '@/lib/plan-policies'
import { countEffectivePlanSubscribers } from '@/lib/plan-subscriber-counts'
import { usagePeriodKeys } from '@/lib/usage-periods'

export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  return withRequestDatabase(async (db) => {
    const { today, weekStart, monthStart } = usagePeriodKeys()
    const now = new Date()
    const activeAnyEntitlement = and(
      lte(planEntitlements.startsAt, now),
      or(isNull(planEntitlements.expiresAt), gt(planEntitlements.expiresAt, now)),
    )

    const [rawPlanRows, [userCount], effectiveSubscriptions, purchaseMappings] = await Promise.all([
      db.select({
        id: subscriptionPlans.id,
        projectId: subscriptionPlans.projectId,
        projectName: projects.name,
        name: subscriptionPlans.name,
        description: subscriptionPlans.description,
        rank: subscriptionPlans.rank,
        rateLimit: subscriptionPlans.rateLimit,
        dailyLimit: subscriptionPlans.dailyLimit,
        weeklyLimit: subscriptionPlans.weeklyLimit,
        monthlyLimit: subscriptionPlans.monthlyLimit,
        isDefault: subscriptionPlans.isDefault,
      })
      .from(subscriptionPlans)
      .leftJoin(projects, eq(projects.id, subscriptionPlans.projectId))
      .orderBy(subscriptionPlans.rank, subscriptionPlans.createdAt),
      db.select({ count: count() }).from(user),
      db.select({ userId: planEntitlements.userId, planId: planEntitlements.planId })
        .from(planEntitlements)
        .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, planEntitlements.planId))
        .where(activeAnyEntitlement)
        .groupBy(planEntitlements.userId, planEntitlements.planId, subscriptionPlans.rank)
        .orderBy(desc(subscriptionPlans.rank)),
      db.select({ externalOfferId: providerOfferMappings.externalOfferId, planId: skus.planId })
        .from(providerOfferMappings)
        .innerJoin(skus, eq(skus.id, providerOfferMappings.skuId))
        .where(and(eq(providerOfferMappings.providerId, 'psp-afdian'), eq(providerOfferMappings.externalOfferType, 'plan'), eq(providerOfferMappings.enabled, true), eq(skus.kind, 'plan'), eq(skus.active, true)))
        .orderBy(desc(providerOfferMappings.updatedAt)),
    ])
    const subscriberCounts = countEffectivePlanSubscribers({ plans: rawPlanRows, totalUsers: userCount?.count ?? 0, entitlements: effectiveSubscriptions })
    const checkoutByPlan = new Map<string, string>()
    for (const mapping of purchaseMappings) {
      if (!mapping.planId || checkoutByPlan.has(mapping.planId)) continue
      checkoutByPlan.set(mapping.planId, afdianCheckoutUrl(mapping.externalOfferId))
    }
    const planRows = rawPlanRows.map((plan) => ({ ...plan, subscriberCount: subscriberCounts.get(plan.id) ?? 0, purchaseUrl: checkoutByPlan.get(plan.id) ?? null }))

    const activeEntitlement = and(
      eq(planEntitlements.userId, session.user.id),
      lte(planEntitlements.startsAt, now),
      or(isNull(planEntitlements.expiresAt), gt(planEntitlements.expiresAt, now)),
    )

    const [[userRow], heldPlans, [benefits], [creditBalance], [creditBenefits], linkedAccounts] = await Promise.all([
      db.select({ id: user.id, name: user.name, image: user.image, role: shownRole(), createdAt: user.createdAt }).from(user).where(eq(user.id, session.user.id)).limit(1),
      readHeldPlans(db, session.user.id, now),
      db.select({ count: count() }).from(planEntitlements).where(activeEntitlement),
      db.select({ total: sql<number>`coalesce(sum(${creditGrants.remainingCredits}), 0)::int`.mapWith(Number) }).from(creditGrants).where(and(eq(creditGrants.userId, session.user.id), gt(creditGrants.remainingCredits, 0), or(isNull(creditGrants.expiresAt), gt(creditGrants.expiresAt, now)))),
      db.select({ count: count() }).from(creditGrants).where(and(eq(creditGrants.userId, session.user.id), gt(creditGrants.remainingCredits, 0), or(isNull(creditGrants.expiresAt), gt(creditGrants.expiresAt, now)))),
      db.select({ providerId: account.providerId }).from(account).where(eq(account.userId, session.user.id)),
    ])

    const isLinked = (providerId: string) => linkedAccounts.some((item) => item.providerId === providerId)

    // The overview describes the shared plans; plans of single projects are listed apart.
    const defaults = await readDefaultPlans(db)
    const defaultPlan = defaults.find((plan) => plan.projectId === null) ?? null
    const currentPlan = heldPlans.find((plan) => plan.projectId === null) ?? defaultPlan
    const projectPlans = [...new Set(heldPlans.map((plan) => plan.projectId))].filter((projectId) => projectId !== null)
      .map((projectId) => heldPlans.find((plan) => plan.projectId === projectId)!)

    const usageFor = async (planId: string | undefined) => {
      if (!planId) return { daily: 0, weekly: 0, monthly: 0 }
      const [usage] = await db.select({
        daily: sql<number>`coalesce(sum(${apiUsage.requestCount}) filter (where ${apiUsage.usageDate} = ${today}), 0)::int`.mapWith(Number),
        weekly: sql<number>`coalesce(sum(${apiUsage.requestCount}) filter (where ${apiUsage.usageDate} >= ${weekStart}), 0)::int`.mapWith(Number),
        monthly: sql<number>`coalesce(sum(${apiUsage.requestCount}) filter (where ${apiUsage.usageDate} >= ${monthStart}), 0)::int`.mapWith(Number),
      }).from(apiUsage).where(and(eq(apiUsage.userId, session.user.id), eq(apiUsage.planId, planId), gte(apiUsage.usageDate, monthStart < weekStart ? monthStart : weekStart)))
      return { daily: usage?.daily ?? 0, weekly: usage?.weekly ?? 0, monthly: usage?.monthly ?? 0 }
    }
    const [usage, defaultUsage, projectUsages] = await Promise.all([usageFor(currentPlan?.planId), usageFor(defaultPlan?.planId), Promise.all(projectPlans.map((plan) => usageFor(plan.planId)))])

    return NextResponse.json({
      authenticated: true,
      user: userRow ?? {
        id: session.user.id,
        name: session.user.name,
        image: session.user.image,
        role: 'user',
        createdAt: session.user.createdAt,
      },
      currentPlan,
      usage,
      defaultPlan,
      defaultUsage,
      projectPlans: projectPlans.map((plan, index) => ({ ...plan, projectName: planRows.find((item) => item.id === plan.planId)?.projectName ?? null, usage: projectUsages[index] })),
      activeBenefits: (benefits?.count ?? 0) + (creditBenefits?.count ?? 0),
      creditsRemaining: creditBalance?.total ?? 0,
      afdian: { linked: isLinked(AFDIAN_PROVIDER_ID), oauthConfigured: isAfdianOAuthConfigured() },
      profileHubLinkRequired: getProfileHubOAuthConfig() !== null && !isLinked(PROFILEHUB_PROVIDER_ID),
      plans: planRows,
    })
  })
}
