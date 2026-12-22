# ProfileHub 账号登录

在 IdP（ProfileHub）中创建机密客户端，登记：

- 本地 callback：`http://localhost:3001/api/auth/callback/profilehub`
- 本地 post-logout callback：`http://localhost:3001/login`
- scopes：`openid profile email offline_access`
- 启用 authorization_code 与 refresh_token

在本项目 `.env.local` 配置：

```dotenv
BETTER_AUTH_URL=http://localhost:3001
PROFILEHUB_ISSUER_URL=https://profile.l2cl.link
PROFILEHUB_CLIENT_ID=在IdP控制台获取
PROFILEHUB_CLIENT_SECRET=在IdP控制台获取
```

IdP 必须配置 RSA PKCS8 私钥；本项目不持有该私钥，使用 Discovery/JWKS 验证 ID Token。先启动 IdP，确认 Discovery 可访问，再用 `pnpm dev --port 3001` 启动本项目。配置完整后登录页显示“使用 ProfileHub 登录”；不配置时不注册该 provider。

退出登录只结束 AccessHub 的会话，ProfileHub 保持登录，和用 GitHub 登录的网站一样；之后再点“使用 ProfileHub 登录”通常会直接登录。退出后的登录页提供次要入口“同时退出 ProfileHub”，供公用电脑使用：它跳到 `/oauth/logout`（带 `client_id` 和已登记的 `post_logout_redirect_uri`），在 ProfileHub 确认后返回 `/login`。其他接入 ProfileHub 的项目也按这个约定：默认只退出自己，不弹窗询问。

GitHub/爱发电仍然可用。账号保持禁止隐式链接；如果 ProfileHub 用户邮箱与已有账号相同，应通过明确的绑定流程连接账号。ProfileHub 在 `trustedProviders` 里，只是让已登录用户能绑定邮箱未验证的 ProfileHub 账号；`disableImplicitLinking` 必须保持开启，否则会按邮箱自动合并账号。

生产配置使用 HTTPS 和真实域名，回调必须逐字登记。服务器 Secret 不得设置为 NEXT_PUBLIC_*。本次未修改原有数据库环境变量。

## 登录方式统一到 ProfileHub

第一步（当前）：Passkey、验证器在 ProfileHub 的安全设置（`/profile?tab=security`）管理，AccessHub 不再接受新的 Passkey、验证器和 GitHub 绑定。以前添加的继续有效，也可以移除。没有关联 ProfileHub 的用户会在控制台首页和个人中心看到绑定提示；绑定由用户登录后主动完成，按 ProfileHub 的 `sub` 记录，不会因为邮箱相同自动合并。

敏感操作的重新验证使用邮箱验证码或以前添加的 Passkey；通过 ProfileHub 登录本身不算近期强验证。绑定登录方式、移除旧 Passkey 和关闭双重验证都要求近期强验证。

第二步：用户都关联后，再关闭其他登录方式。关闭前先用下面的只读查询确认还有多少人没有关联：

```sql
SELECT u.role,
       count(*) AS total,
       count(*) FILTER (WHERE NOT EXISTS (
         SELECT 1 FROM account a WHERE a."userId" = u.id AND a."providerId" = 'profilehub'
       )) AS not_linked
FROM "user" u
GROUP BY u.role
ORDER BY u.role;
```

在 ProfileHub 仓库可运行：

```bash
L2CL_PATH=/Users/liuchunlang/l2cl pnpm run test:oauth
```

该测试加载本项目已安装的 Better Auth 1.7.4 和 `lib/profilehub-oauth.ts`，使用隔离存储验证授权、PKCE/nonce、JWKS、会话、刷新与登出，不写入本项目业务数据库。HTTP fetch 被转发到 IdP Route Handler，因此还需要实际浏览器验证网络、Cookie 和数据库 hooks。

Better Auth 1.7.4 的刷新接口按账户记录的 accountId 选择账号，不接受只传 providerId。

## 管理员由 ProfileHub 角色决定

不设置 `PROFILEHUB_ADMIN_ROLE` 时，管理员由本地 `user.role` 决定。把它设为 ProfileHub 的角色编码后，只看 ProfileHub：在 AccessHub 应用里有这个角色的人是管理员，本地 `user.role` 不再起作用，也不会被改动。角色名可以改，判断只用编码。

按这个顺序启用：

1. 在 ProfileHub 的 AccessHub 应用里新建角色，例如编码 `admin`，分配给现有的每一位管理员。**不要设为默认角色**，否则所有没有单独分配角色的人都会成为管理员。
2. 确认这些管理员都已在 AccessHub 绑定 ProfileHub（个人中心 → 账号绑定）。
3. 在该应用的 OAuth 客户端允许 `permissions` scope。漏掉这一步，启用后所有人都无法用 ProfileHub 登录。
4. 把 `PROFILEHUB_ADMIN_ROLE` 设为角色编码。
5. 管理员打开 `/admin`，按提示用 ProfileHub 重新登录一次。

想退回时删除 `PROFILEHUB_ADMIN_ROLE`，原来的本地管理员立即恢复。

启用后的行为：

- AccessHub 用登录时得到的令牌查询 UserInfo 的 `role_codes`，结果最多用 1 分钟。收回角色后，后台和管理员的 API 特权在 1 分钟内失效。
- 连接不上 ProfileHub 时，已确认的管理员最多继续 1 小时，之后要等恢复。普通用户不受影响。
- 刷新令牌过期或被吊销后，管理员需要用 ProfileHub 重新登录；在此之前，其 API Key 按普通用户的计划计算。
- 用其他方式登录的管理员，只要绑定的 ProfileHub 账号有角色，同样有效。
- 后台用户列表显示的是最近一次读到的角色，不用于授权。

## 停用账号的通知

账号在 ProfileHub 停用或删除时，ProfileHub 会通知 AccessHub（OIDC Back-Channel Logout）。在 ProfileHub 的应用接入页，把“停用通知地址”填为 `https://l2cl.link/api/auth-events/backchannel-logout`。部署了接收接口之后再填写。

收到通知后：

- 该用户的登录会话全部结束，所有登录方式都被拒绝，API Key 返回 `403 account_disabled`。订单、计划和 Credits 都保留。
- 账号恢复后，用户使用 ProfileHub 重新登录一次，即可解除。只恢复账号而不登录，API Key 不会恢复。
- 与管理员在 AccessHub 设置的“暂停使用”互不影响，任何一方都不会解除另一方。
- 普通登出的通知只结束通知时间之前的会话。

令牌无效时返回 400；读不到公钥或数据库暂时不可用时返回 503，由 ProfileHub 重试。重复处理同一通知没有副作用，所以不保存 `jti`。未绑定 ProfileHub 的用户不受影响；绑定后用户不能自行解除，否则通知找不到对应用户。

## 域名与配置迁移

生产 IdP 地址为 `https://profile.l2cl.link`，Discovery 为 `https://profile.l2cl.link/.well-known/openid-configuration`。AccessHub 生产回调为 `https://l2cl.link/api/auth/callback/profilehub`，退出回调为 `https://l2cl.link/login`。完全本地联调时可将 `PROFILEHUB_ISSUER_URL` 改为 `http://localhost:3000`。

配置只使用 `PROFILEHUB_ISSUER_URL`、`PROFILEHUB_CLIENT_ID`、`PROFILEHUB_CLIENT_SECRET`，密钥只能保存在服务器 Secret 中。Better Auth 的 `providerId` 固定为 `profilehub`，ProfileHub 客户端必须逐字登记上述回调。

## 历史生产联调（2026-09-17）

以下为旧域名时期的历史验收，不能作为新域名部署成功的证明。本应用为 `https://l2cl.link`；Client ID 为 `l2cl-production`。三个旧版 OAuth 配置以 Cloudflare Secret 保存。当时验收 Worker 版本为 `e3a2677f-94ba-47a0-a783-cb782571d973`。

Workers 不允许模块初始化期间发起 Discovery 网络请求，因此 `lib/auth.ts` 延迟至请求期间创建 Better Auth 实例，并以 60 秒 TTL 缓存。不要恢复模块顶层的 `betterAuth(...)` 调用或永久缓存，否则临时 Discovery 故障会让 Generic OAuth Provider 在整个 isolate 生命周期内被跳过，登录返回 `PROVIDER_NOT_FOUND`。

AccessHub 与 ProfileHub 位于同一个 Cloudflare Zone，而 ProfileHub 的源站在 Vercel。生产环境通过私有 `PROFILEHUB_EGRESS` Service Binding，将 Discovery、JWKS、Token 和 UserInfo 请求交给不对公网开放的 Commerce Worker 出站；允许列表之外的请求一律返回 404。Commerce Worker 启用 `global_fetch_private_origin`，并使用 `cf.resolveOverride=profile-origin.l2cl.link`；对应 DNS-only CNAME `profile-origin.l2cl.link → adf765e2ab80737c.vercel-dns-017.com`，从而绕过同 Zone Worker 路由。浏览器授权地址、TLS SNI、HTTP Host、OIDC issuer 和所有公开文案仍为 `https://profile.l2cl.link`。

已通过生产 HTTPS 脚本验证登录、回调、JWKS 验签、PostgreSQL 建号 hook、默认 API Key、刷新、UserInfo、RP/IdP 双端退出及 state 返回。使用独立 Cookie 容器和非管理员测试账号；测试账号及默认 API Key 已清理，IdP 测试账号已禁用并撤销刷新令牌。浏览器仅确认登录入口渲染，尚未完成完整浏览器点击式 E2E。
