import { ShieldCheck } from 'lucide-react'
import { requireSession } from '@/lib/account'
import { getAccountProfile, getAccountSecurity } from '@/lib/account/read-models'
import { getProfileHubSecurityUrl, PROFILEHUB_PROVIDER_ID } from '@/lib/profilehub-oauth'
import { PageIntro } from '@/components/account/ui'
import { SecuritySettings } from '@/components/account/security-settings'

export default async function SecurityPage() {
  const session = await requireSession()
  const [profile, security] = await Promise.all([getAccountProfile(session.user.id), getAccountSecurity(session.user.id, session.session.id)])
  return <><PageIntro icon={ShieldCheck} title="登录与安全" description="维护邮箱、登录方式和活跃设备。敏感操作需要近期强验证会话。"/><SecuritySettings email={profile?.email || session.user.email} emailVerified={profile?.emailVerified ?? session.user.emailVerified} hasCredential={security.hasCredential} twoFactorEnabled={profile?.twoFactorEnabled ?? false} hasTotp={security.hasTotp} passkeys={security.passkeys} profileHubSecurityUrl={getProfileHubSecurityUrl()} profileHubLinked={security.identities.some((item) => item.provider === PROFILEHUB_PROVIDER_ID)} sessions={security.sessions}/></>
}
