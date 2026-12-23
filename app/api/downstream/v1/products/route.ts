import { NextResponse } from 'next/server'
import { authenticateProject } from '@/lib/projects'
import { listProjectProducts, storefrontPath } from '@/lib/storefront'

const headers = { 'cache-control': 'no-store, private' }

/** The calling project's own products on sale. `purchaseUrl` is null for those sold by redeem code only. */
export async function GET(request: Request) {
  const project = await authenticateProject(request)
  if (!project) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: { ...headers, 'www-authenticate': 'Bearer' } })
  const origin = process.env.BETTER_AUTH_URL || new URL(request.url).origin
  const products = (await listProjectProducts(project.id)).map(({ purchasable, ...product }) => ({ ...product, purchaseUrl: purchasable ? new URL(storefrontPath(project.code, product.product), origin).toString() : null }))
  return NextResponse.json({ application: project.code, products }, { headers })
}
