import { ShieldCheck } from 'lucide-react'
import { requireSession } from '@/lib/account'
import { getAccountProfile, getAccountSecurity } from '@/lib/account/read-models'
import { getProfileHubSecurityUrl } from '@/lib/profilehub-oauth'
import { PageIntro } from '@/components/account/ui'
import { SecuritySettings } from '@/components/account/security-settings'

export default async function SecurityPage() {
  const session = await requireSession()
  const [profile, security] = await Promise.all([getAccountProfile(session.user.id), getAccountSecurity(session.user.id, session.session.id)])
  return <><PageIntro icon={ShieldCheck} title="登录与安全" description="查看登录账号和活跃设备。敏感操作需要近期在 ProfileHub 登录过。"/><SecuritySettings email={profile?.email || session.user.email} emailVerified={profile?.emailVerified ?? session.user.emailVerified} profileHubSecurityUrl={getProfileHubSecurityUrl()} sessions={security.sessions}/></>
}
