import { randomBytes } from 'node:crypto'
import { and, asc, desc, eq, gte } from 'drizzle-orm'
import { afdianCheckoutUrl } from '@/lib/afdian-commerce'
import { db } from '@/lib/db'
import { buyerReferences, orders, projects, providerOfferMappings, redeemCodes, skus } from '@/lib/db/schema'

/**
 * Project products that can be bought here: on sale, and connected to an Afdian plan, which has
 * its own checkout address. Models (`sku`) are chosen on Afdian's product page, so they have none.
 */
const onSale = and(
  eq(skus.kind, 'external'), eq(skus.active, true), eq(projects.enabled, true),
  eq(providerOfferMappings.providerId, 'psp-afdian'), eq(providerOfferMappings.externalOfferType, 'plan'), eq(providerOfferMappings.enabled, true),
)

const offers = () => db.select({ id: skus.id, name: skus.name, description: skus.description, product: skus.externalProduct, months: skus.durationValue, units: providerOfferMappings.unitsPerItem, offerId: providerOfferMappings.externalOfferId })
  .from(skus).innerJoin(projects, eq(projects.id, skus.projectId)).innerJoin(providerOfferMappings, eq(providerOfferMappings.skuId, skus.id))

const order = [asc(skus.durationValue), asc(skus.createdAt), desc(providerOfferMappings.updatedAt)]

/** Every product on sale that the project provides. `purchasable`: it has a page here where customers can pay. */
export async function listProjectProducts(projectId: string) {
  const [rows, buyable] = await Promise.all([
    db.select({ product: skus.externalProduct, name: skus.name, months: skus.durationValue }).from(skus)
      .where(and(eq(skus.kind, 'external'), eq(skus.active, true), eq(skus.projectId, projectId))).orderBy(asc(skus.durationValue), asc(skus.createdAt)),
    offers().where(and(onSale, eq(skus.projectId, projectId))),
  ])
  const purchasable = new Set(buyable.map((offer) => offer.product))
  const products = new Map<string, { product: string; purchasable: boolean; items: Array<{ name: string; months: number }> }>()
  for (const { product, ...item } of rows) {
    const entry = products.get(product!) ?? { product: product!, purchasable: purchasable.has(product), items: [] }
    entry.items.push(item)
    products.set(product!, entry)
  }
  return [...products.values()]
}

export const storefrontPath = (projectCode: string, product: string) => `/buy/${encodeURIComponent(projectCode)}/${encodeURIComponent(product)}`

export async function readStorefront(projectCode: string, product: string) {
  const [project] = await db.select({ id: projects.id, name: projects.name, siteUrl: projects.siteUrl }).from(projects).where(and(eq(projects.code, projectCode), eq(projects.enabled, true))).limit(1)
  if (!project) return null
  const rows = await offers().where(and(onSale, eq(skus.projectId, project.id), eq(skus.externalProduct, product))).orderBy(...order)
  const items = rows.filter((row, index) => rows.findIndex((other) => other.id === row.id) === index)
  return items.length ? { project, items: items.map(({ id, name, description, months, units }) => ({ id, name, description, months: months * units })) } : null
}

/** The same for every purchase of a user: it says who is buying, never what or for how much. */
async function buyerReference(userId: string) {
  await db.insert(buyerReferences).values({ userId, reference: `AH-${randomBytes(12).toString('hex').toUpperCase()}` }).onConflictDoNothing({ target: buyerReferences.userId })
  const [row] = await db.select({ reference: buyerReferences.reference }).from(buyerReferences).where(eq(buyerReferences.userId, userId)).limit(1)
  return row.reference
}

export async function startCheckout(skuId: string, userId: string) {
  const [offer] = await offers().where(and(onSale, eq(skus.id, skuId))).orderBy(...order).limit(1)
  return offer ? afdianCheckoutUrl(offer.offerId, await buyerReference(userId)) : null
}

export type CheckoutState = 'waiting' | 'done' | 'code'

/** `code`: paid, but the codes went to the payer's Afdian messages. This never shows them. */
export async function readCheckoutState(input: { skuId: string; userId: string; since: Date }): Promise<CheckoutState> {
  const [paid] = await db.select({ redeemedBy: redeemCodes.redeemedBy }).from(orders).innerJoin(redeemCodes, eq(redeemCodes.orderId, orders.id))
    .where(and(eq(orders.startedBy, input.userId), eq(redeemCodes.skuId, input.skuId), gte(orders.createdAt, input.since))).orderBy(desc(orders.createdAt)).limit(1)
  return !paid ? 'waiting' : paid.redeemedBy === input.userId ? 'done' : 'code'
}
