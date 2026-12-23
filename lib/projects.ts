import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { and, asc, desc, eq, gt, lte } from 'drizzle-orm'
import { normalizeServiceBaseUrl, sealServiceAuth } from '@/lib/api-services'
import { db } from '@/lib/db'
import { activityLogs, projectReplacedCredentials, projects } from '@/lib/db/schema'

const PROJECT_TOKEN_PREFIX = 'ahp_'
/** How long replaced credentials keep working, so that a project can switch without a gap. */
export const CREDENTIAL_OVERLAP_MS = 24 * 3_600_000
/** Bounds how often one delivery is repeated when a receiver rejects every signature. */
const MAX_REPLACED_SIGNING_SECRETS = 2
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

export async function listProjects() {
  const [rows, replaced] = await Promise.all([
    db.select(publicProject).from(projects).orderBy(asc(projects.name)),
    db.select({ projectId: projectReplacedCredentials.projectId, tokenPrefix: projectReplacedCredentials.tokenPrefix, expiresAt: projectReplacedCredentials.expiresAt }).from(projectReplacedCredentials)
      .where(gt(projectReplacedCredentials.expiresAt, new Date())).orderBy(desc(projectReplacedCredentials.expiresAt)),
  ])
  return rows.map((project) => ({ ...project, replacedCredentials: replaced.filter((item) => item.projectId === project.id).map(({ tokenPrefix, expiresAt }) => ({ tokenPrefix, expiresAt })) }))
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

/** Issues a new API token and signing secret, shown only here. The pair it replaces keeps working for `CREDENTIAL_OVERLAP_MS`, unless credentials leaked: then every earlier pair stops at once. */
export async function issueProjectCredentials(id: string, actorId: string, { leaked = false } = {}) {
  const token = `${PROJECT_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
  const signingSecret = `ahs_${randomBytes(32).toString('base64url')}`
  return db.transaction(async (tx) => {
    const [current] = await tx.select({ tokenHash: projects.tokenHash, tokenPrefix: projects.tokenPrefix, secret: projects.signingSecretEncrypted }).from(projects).where(eq(projects.id, id)).for('update').limit(1)
    if (!current) return null
    const now = new Date()
    await tx.delete(projectReplacedCredentials).where(and(eq(projectReplacedCredentials.projectId, id), leaked ? undefined : lte(projectReplacedCredentials.expiresAt, now)))
    if (!leaked && current.tokenHash && current.secret) {
      await tx.insert(projectReplacedCredentials).values({ id: randomUUID(), projectId: id, tokenHash: current.tokenHash, tokenPrefix: current.tokenPrefix, signingSecretEncrypted: current.secret, replacedAt: now, expiresAt: new Date(now.getTime() + CREDENTIAL_OVERLAP_MS) })
    }
    const [project] = await tx.update(projects).set({ tokenHash: hashToken(token), tokenPrefix: `${token.slice(0, 12)}…`, signingSecretEncrypted: sealServiceAuth({ token: signingSecret }), updatedAt: now })
      .where(eq(projects.id, id)).returning(publicProject)
    await tx.insert(activityLogs).values({ id: randomUUID(), actorId, action: 'project.credentials_issued', resourceType: 'project', resourceId: id, detail: `${project.code} ${project.tokenPrefix}${leaked ? '，旧凭据已停用' : ''}` })
    return { project, token, signingSecret }
  })
}

/** Ends the overlap now, for example when the replaced credentials leaked. Returns null for an unknown project. */
export async function revokeReplacedCredentials(id: string, actorId: string) {
  return db.transaction(async (tx) => {
    const [project] = await tx.select({ code: projects.code }).from(projects).where(eq(projects.id, id)).for('update').limit(1)
    if (!project) return null
    const revoked = await tx.delete(projectReplacedCredentials).where(eq(projectReplacedCredentials.projectId, id)).returning({ tokenPrefix: projectReplacedCredentials.tokenPrefix })
    if (revoked.length) await tx.insert(activityLogs).values({ id: randomUUID(), actorId, action: 'project.replaced_credentials_revoked', resourceType: 'project', resourceId: id, detail: `${project.code} ${revoked.map((item) => item.tokenPrefix).join(' ')}` })
    return { revoked: revoked.length }
  })
}

/** Encrypted signing secrets the project may still verify with, newest first. */
export async function readSigningSecrets(projectId: string) {
  const [[project], replaced] = await Promise.all([
    db.select({ secret: projects.signingSecretEncrypted }).from(projects).where(eq(projects.id, projectId)).limit(1),
    db.select({ secret: projectReplacedCredentials.signingSecretEncrypted }).from(projectReplacedCredentials)
      .where(and(eq(projectReplacedCredentials.projectId, projectId), gt(projectReplacedCredentials.expiresAt, new Date()))).orderBy(desc(projectReplacedCredentials.replacedAt)).limit(MAX_REPLACED_SIGNING_SECRETS),
  ])
  return project?.secret ? [project.secret, ...replaced.map((item) => item.secret)] : []
}

export async function authenticateProject(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
  if (!token?.startsWith(PROJECT_TOKEN_PREFIX)) return null
  const tokenHash = hashToken(token)
  const [project] = await db.select({ id: projects.id, code: projects.code }).from(projects).where(and(eq(projects.tokenHash, tokenHash), eq(projects.enabled, true))).limit(1)
  if (project) return project
  const [replaced] = await db.select({ id: projects.id, code: projects.code }).from(projectReplacedCredentials).innerJoin(projects, eq(projects.id, projectReplacedCredentials.projectId))
    .where(and(eq(projectReplacedCredentials.tokenHash, tokenHash), gt(projectReplacedCredentials.expiresAt, new Date()), eq(projects.enabled, true))).limit(1)
  return replaced ?? null
}

export function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  return (error as { code?: unknown }).code === '23505' || isUniqueViolation((error as { cause?: unknown }).cause)
}
