type SetupProject = { tokenPrefix: string | null; webhookUrl: string | null; siteUrl: string | null }
type SetupEvent = { type: string; deliveryStatus: string; lastError: string | null }

export type SetupStep = 'credentials' | 'webhook' | 'product' | 'redeem' | 'delivery' | 'site'
export type SetupProgress = { steps: Array<{ key: SetupStep; done: boolean; optional: boolean }>; next: SetupStep | null; complete: boolean; lastError: string | null }

/** What is still missing before a purchase reaches the project. `events` are newest first. */
export function projectSetup(project: SetupProject, activeProducts: number, events: SetupEvent[]): SetupProgress {
  const pushes = Boolean(project.webhookUrl)
  const steps: SetupProgress['steps'] = [
    { key: 'credentials', done: Boolean(project.tokenPrefix), optional: false },
    { key: 'webhook', done: pushes, optional: true },
    { key: 'product', done: activeProducts > 0, optional: false },
    { key: 'redeem', done: events.length > 0, optional: false },
    // Without a notification address, AccessHub does not know whether the project has read the purchase.
    ...(pushes ? [{ key: 'delivery' as const, done: events.some((event) => event.deliveryStatus === 'delivered'), optional: false }] : []),
    { key: 'site', done: Boolean(project.siteUrl), optional: true },
  ]
  const next = steps.find((step) => !step.done && !step.optional)?.key ?? null
  return { steps, next, complete: next === null, lastError: events.find((event) => event.deliveryStatus !== 'delivered' && event.lastError)?.lastError ?? null }
}

/** What to check in the project for an error that the delivery of a purchase recorded. */
export function deliveryAdvice(error: string) {
  const status = Number(/HTTP (\d{3})/.exec(error)?.[1])
  if (status === 401 || status === 403) return '签名没有通过。请确认项目里填的是最近一次生成的签名密钥。'
  if (status === 404 || status === 405) return '这个地址没有接收通知的接口。请核对通知地址，并确认项目已经部署。'
  if (status >= 300 && status < 400) return '通知地址跳转到了别处。请填写跳转后的地址。'
  if (status >= 400 && status < 500) return '项目拒绝了这次通知。请核对商品标识在项目里是否存在，再查看项目日志。'
  if (status >= 500) return '项目处理时出错，或者没有启动。请查看项目日志。'
  if (error.includes('尚未配置')) return '请先生成凭据并填写通知地址。'
  return '没有连上项目。请确认通知地址可以从公网访问，并且项目能在 10 秒内回应。'
}
