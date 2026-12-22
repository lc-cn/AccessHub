import { requireEmailConfig, type SmtpConfig } from './config.ts'
import { describeDeliveryError } from './delivery-error.ts'
import type { EmailMessage } from './index.ts'

const MAILJET_SEND_URL = 'https://api.mailjet.com/v3.1/send'
const RESEND_SEND_URL = 'https://api.resend.com/emails'

type MailjetAddress = { Email: string; Name?: string }
type MailjetResponse = {
  ErrorMessage?: string
  Messages?: Array<{
    Status?: string
    Errors?: Array<{ ErrorMessage?: string; ErrorCode?: string }>
  }>
}

export function parseMailAddress(value: string): MailjetAddress {
  const formatted = value.match(/^\s*"?([^"<]*)"?\s*<([^<>]+)>\s*$/)
  if (formatted) {
    const name = formatted[1].trim()
    return { Email: formatted[2].trim(), ...(name ? { Name: name } : {}) }
  }
  return { Email: value.trim() }
}

export function buildMailjetPayload(message: EmailMessage, config: SmtpConfig) {
  return {
    Messages: [{
      From: parseMailAddress(config.from),
      To: [parseMailAddress(message.to)],
      Subject: message.subject,
      TextPart: message.text,
      HTMLPart: message.html,
    }],
  }
}

export async function sendViaMailjet(
  message: EmailMessage,
  config: SmtpConfig,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  if (!config.user || !config.pass) throw new Error('Mailjet API 发送需要 SMTP_USER 和 SMTP_PASS。')
  const response = await fetcher(MAILJET_SEND_URL, {
    method: 'POST',
    headers: {
      authorization: `Basic ${btoa(`${config.user}:${config.pass}`)}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(buildMailjetPayload(message, config)),
  })
  const result = await response.json().catch(() => null) as MailjetResponse | null
  const failed = result?.Messages?.find((item) => item.Status !== 'success')
  if (!response.ok || !result?.Messages?.length || failed) {
    const detail = failed?.Errors?.[0]
    const reason = detail?.ErrorMessage || detail?.ErrorCode || result?.ErrorMessage || `HTTP ${response.status}`
    throw new Error(`Mailjet 邮件发送失败：${describeDeliveryError(new Error(reason))}`)
  }
}

/** SMTP_PASS holds the API key, as it does for Resend's own SMTP server. */
export async function sendViaResend(
  message: EmailMessage,
  config: SmtpConfig,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const apiKey = config.pass?.trim()
  if (!apiKey) throw new Error('Resend API 发送需要 SMTP_PASS。')
  // An invalid header value would be quoted, key included, in the runtime's own error.
  if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new Error('SMTP_PASS 含有空白或非法字符，请重新填写 Resend API key。')
  const response = await fetcher(RESEND_SEND_URL, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
      // Resend refuses requests without a User-Agent, and Workers do not add one.
      'user-agent': 'AccessHub',
    },
    body: JSON.stringify({
      from: config.from,
      to: [message.to],
      subject: message.subject,
      html: message.html,
      text: message.text,
    }),
  })
  const result = await response.json().catch(() => null) as { id?: string; message?: string; name?: string } | null
  if (!response.ok || !result?.id) {
    const reason = result?.message || result?.name || `HTTP ${response.status}`
    throw new Error(`Resend 邮件发送失败：${describeDeliveryError(new Error(reason))}`)
  }
}

/** Workers send over the provider's HTTPS API, so SMTP_HOST selects the provider. */
export function selectTransport(host: string): typeof sendViaResend {
  if (/(^|\.)resend\.com$/i.test(host)) return sendViaResend
  if (/(^|\.)mailjet\.com$/i.test(host)) return sendViaMailjet
  throw new Error('Cloudflare 邮件传输要求 SMTP_HOST 使用 Resend 或 Mailjet。')
}

export async function sendWithConfiguredTransport(message: EmailMessage): Promise<void> {
  const config = requireEmailConfig()
  await selectTransport(config.host)(message, config)
}

export function resetConfiguredTransport(): void {}
