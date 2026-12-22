import { Link2 } from 'lucide-react'
import { requireSession } from '@/lib/account'
import { getAccountSecurity } from '@/lib/account/read-models'
import { isAfdianOAuthConfigured } from '@/lib/afdian-oauth'
import { ConnectionsList } from '@/components/account/connections-list'
import { PageIntro, Panel } from '@/components/account/ui'

export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  const session = await requireSession()
  const security = await getAccountSecurity(session.user.id, session.session.id)
  const { error } = await searchParams
  return <><PageIntro icon={Link2} title="账号绑定" description="用 ProfileHub 登录，绑定爱发电后购买的订单会自动归到这个账户。"/><Panel title="已关联的账号" description="OAuth 密钥、访问令牌和外部平台用户 ID 不会显示在这里。"><ConnectionsList identities={security.identities} linkError={error ? String(error) : null} afdianAvailable={isAfdianOAuthConfigured()}/></Panel></>
}
