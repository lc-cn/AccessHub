import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { and, asc, eq } from 'drizzle-orm'
import { normalizeServiceBaseUrl, sealServiceAuth } from '@/lib/api-services'
import { db } from '@/lib/db'
import { activityLogs, projects } from '@/lib/db/schema'

const PROJECT_TOKEN_PREFIX = 'ahp_'
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

export function parseProjectInput(body: Record<string, unknown>) {
  const code = String(body.code || '').trim().toLowerCase()
  const name = String(body.name || '').trim()
  const rawUrl = String(body.webhookUrl || '').trim()
  if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(code)) return { ok: false, error: '项目编码需为 2–64 位小写字母、数字、横线或下划线' } as const
  if (!name || name.length > 80) return { ok: false, error: '项目名称需为 1–80 个字符' } as const
  let webhookUrl: string | null = null
  if (rawUrl) {
    const url = normalizeServiceBaseUrl(rawUrl)
    if (!url.ok || !url.value.startsWith('https://')) return { ok: false, error: '通知地址必须是公网 HTTPS 地址，且不含查询参数' } as const
    webhookUrl = url.value
  }
  // Left out by clients that do not know it, and then kept as it is.
  let siteUrl: string | null | undefined
  if (body.siteUrl !== undefined) {
    const rawSite = String(body.siteUrl || '').trim()
    const url = rawSite ? normalizeServiceBaseUrl(rawSite) : null
    if (url && (!url.ok || !url.value.startsWith('https://'))) return { ok: false, error: '服务网址必须是公网 HTTPS 地址，且不含查询参数' } as const
    siteUrl = url?.ok ? url.value : null
  }
  return { ok: true, value: { code, name, webhookUrl, ...(siteUrl === undefined ? {} : { siteUrl }), enabled: body.enabled !== false } } as const
}

const publicProject = { id: projects.id, code: projects.code, name: projects.name, webhookUrl: projects.webhookUrl, siteUrl: projects.siteUrl, tokenPrefix: projects.tokenPrefix, enabled: projects.enabled, createdAt: projects.createdAt, updatedAt: projects.updatedAt }

export function listProjects() {
  return db.select(publicProject).from(projects).orderBy(asc(projects.name))
}

export async function saveProject(input: { id?: string; actorId: string; value: { code: string; name: string; webhookUrl: string | null; siteUrl?: string | null; enabled: boolean } }) {
  return db.transaction(async (tx) => {
    const [saved] = input.id
      ? await tx.update(projects).set({ ...input.value, updatedAt: new Date() }).where(eq(projects.id, input.id)).returning(publicProject)
      : await tx.insert(projects).values({ id: randomUUID(), ...input.value }).returning(publicProject)
    if (saved) await tx.insert(activityLogs).values({ id: randomUUID(), actorId: input.actorId, action: input.id ? 'project.updated' : 'project.created', resourceType: 'project', resourceId: saved.id, detail: saved.code })
    return saved ?? null
  })
}

/** Issues a new API token and signing secret; the previous pair stops working at once. Both are shown only here. */
export async function issueProjectCredentials(id: string, actorId: string) {
  const token = `${PROJECT_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
  const signingSecret = `ahs_${randomBytes(32).toString('base64url')}`
  return db.transaction(async (tx) => {
    const [project] = await tx.update(projects).set({ tokenHash: hashToken(token), tokenPrefix: `${token.slice(0, 12)}…`, signingSecretEncrypted: sealServiceAuth({ token: signingSecret }), updatedAt: new Date() })
      .where(eq(projects.id, id)).returning(publicProject)
    if (!project) return null
    await tx.insert(activityLogs).values({ id: randomUUID(), actorId, action: 'project.credentials_issued', resourceType: 'project', resourceId: id, detail: `${project.code} ${project.tokenPrefix}` })
    return { project, token, signingSecret }
  })
}

export async function authenticateProject(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
  if (!token?.startsWith(PROJECT_TOKEN_PREFIX)) return null
  const [project] = await db.select({ id: projects.id, code: projects.code }).from(projects).where(and(eq(projects.tokenHash, hashToken(token)), eq(projects.enabled, true))).limit(1)
  return project ?? null
}

export function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  return (error as { code?: unknown }).code === '23505' || isUniqueViolation((error as { cause?: unknown }).cause)
}
