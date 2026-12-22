import { APIError, createAuthMiddleware } from 'better-auth/api'

/**
 * Better Auth logs a failed code delivery and still answers "sent". Report the
 * failure where a code is always sent, which does not reveal whether an address
 * has an account; callers leave other deliveries untracked.
 */
const REPORTED_PATHS = new Set(['/email-otp/send-verification-otp', '/two-factor/send-otp'])

const failedRequests = new WeakSet<Request>()

/** Provider replies can quote the recipient; keep addresses, codes and line breaks out of the log. */
export function describeDeliveryError(error: unknown): string {
  return (error instanceof Error ? error.message : 'unknown error')
    .replace(/\s+/g, ' ')
    .replace(/[^\s<>"'(),:;=]+@[^\s<>"'(),:;=]+/g, '[address]')
    .replace(/\d{6,}/g, '[digits]')
    .slice(0, 200)
}

function logFailure(error: unknown) {
  // Better Auth's own log line keeps only the stack in the Worker build, not the reason.
  console.error(`[email] code delivery failed: ${describeDeliveryError(error)}`)
}

/** Runs a delivery and remembers a failure for the response of this request. */
export async function trackCodeDelivery(request: Request | undefined, deliver: () => Promise<void>): Promise<void> {
  try { await deliver() }
  catch (error) {
    logFailure(error)
    if (request) failedRequests.add(request)
    throw error
  }
}

/**
 * Sends a verification link. Better Auth would report a failure only for
 * unverified accounts, so it is passed on to signed-in users alone.
 */
export async function deliverVerificationLink(isSignedIn: () => Promise<boolean>, deliver: () => Promise<void>): Promise<void> {
  try { await deliver() }
  catch (error) {
    logFailure(error)
    if (await isSignedIn()) throw error
  }
}

export function codeDeliveryPlugin() {
  return {
    id: 'accesshub-code-delivery',
    hooks: {
      after: [{
        matcher(context: { path?: string }) { return REPORTED_PATHS.has(context.path ?? '') },
        handler: createAuthMiddleware(async (ctx) => {
          if (ctx.request && failedRequests.has(ctx.request)) {
            throw new APIError('BAD_GATEWAY', { code: 'CODE_DELIVERY_FAILED', message: '验证码邮件发送失败，请稍后重试。' })
          }
        }),
      }],
    },
  }
}
