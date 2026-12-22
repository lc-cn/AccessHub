# Cloudflare Workers deployment

AccessHub runs on Cloudflare Workers through vinext. The migration keeps the existing PostgreSQL database and introduces two upstream transports:

- `http`: call a public HTTPS origin.
- `worker_binding`: call another Worker through a private Service Binding, without public DNS or an Internet round trip.

Production is moving back here from the Oracle host. Section 7 describes the cutover.

## 1. Authenticate Wrangler

Run this locally. Complete the browser authorization yourself; do not paste an API token into chat or commit it.

```bash
pnpm exec wrangler login
pnpm exec wrangler whoami
```

## 2. Configure runtime values

Build once so vinext creates the deployment config, then add each sensitive value using Wrangler's interactive prompt. The value is read from your terminal and does not need to be pasted into chat:

```bash
pnpm build:vinext
pnpm exec wrangler secret put DATABASE_URL --config dist/server/wrangler.json
pnpm exec wrangler secret put BETTER_AUTH_SECRET --config dist/server/wrangler.json
pnpm exec wrangler secret put GITHUB_CLIENT_ID --config dist/server/wrangler.json
pnpm exec wrangler secret put GITHUB_CLIENT_SECRET --config dist/server/wrangler.json
pnpm exec wrangler secret put SERVICE_CREDENTIALS_KEY --config dist/server/wrangler.json
pnpm exec wrangler secret put AFDIAN_WEBHOOK_SECRET --config dist/server/wrangler.json
pnpm exec wrangler secret put AFDIAN_USER_ID --config dist/server/wrangler.json
pnpm exec wrangler secret put AFDIAN_ADMIN_TOKEN --config dist/server/wrangler.json
pnpm exec wrangler secret put COMMERCE_INTERNAL_SECRET --config dist/server/wrangler.json
pnpm exec wrangler secret put AFDIAN_OAUTH_CLIENT_ID --config dist/server/wrangler.json
pnpm exec wrangler secret put AFDIAN_OAUTH_CLIENT_SECRET --config dist/server/wrangler.json
pnpm exec wrangler secret put PROFILEHUB_ISSUER_URL --config dist/server/wrangler.json
pnpm exec wrangler secret put PROFILEHUB_CLIENT_ID --config dist/server/wrangler.json
pnpm exec wrangler secret put PROFILEHUB_CLIENT_SECRET --config dist/server/wrangler.json
pnpm exec wrangler secret put SMTP_HOST --config dist/server/wrangler.json
pnpm exec wrangler secret put SMTP_FROM --config dist/server/wrangler.json
pnpm exec wrangler secret put SMTP_USER --config dist/server/wrangler.json
pnpm exec wrangler secret put SMTP_PASS --config dist/server/wrangler.json
```

Also configure `BETTER_AUTH_URL`, `SMTP_PORT`, `SMTP_SECURE`, and `FRESH_SESSION_MAX_AGE_MINUTES` with the same command and `--config` option. They are not credentials, but using `wrangler secret put` during the preview phase avoids committing environment-specific values. `NEXT_PUBLIC_AFDIAN_URL` is a build-time public value and must be present in the build environment.

`PROFILEHUB_ADMIN_ROLE` is optional and also set with `wrangler secret put`. Follow the order in [profilehub-oidc.md](profilehub-oidc.md#管理员由-profilehub-角色决定) first; otherwise every ProfileHub sign-in is refused.

Only set optional Afdian, OAuth, or SMTP values for features that are enabled. Never copy `.env.local` into the Worker bundle.

On Cloudflare, mail is sent through the provider's HTTPS API instead of an SMTP TCP socket. `SMTP_HOST` selects the provider; any other host is refused:

| Provider | `SMTP_HOST` | `SMTP_USER` | `SMTP_PASS` |
|----------|-------------|-------------|-------------|
| Resend | `smtp.resend.com` | `resend` | API key; "Sending access" is enough |
| Mailjet | `in-v3.mailjet.com` | API Key | Secret Key |

`SMTP_FROM` must use a domain verified at that provider. `SMTP_PORT` and `SMTP_SECURE` are validated but not used on Cloudflare; set `465` and `true` so the same values also work on Node, which uses the SMTP endpoint through Nodemailer. When switching providers, change all of these together: a mixed set makes every send fail.

## 3. Apply the database migration

Apply SQL files through `drizzle/0023_service_api_contract.sql` to the existing PostgreSQL database before deploying. Migration `0020` renames existing OAuth account identities to the canonical `profilehub` provider, while `0021` starts the privacy-minimized API usage report ledger. Audit and stage the `0018` integrity constraints according to [database-integrity.md](database-integrity.md); it intentionally is not part of an unattended deploy. Existing services are retained as `http` transports, and existing services remain open to all authenticated users until a required permission is selected.

The first preview can use `DATABASE_URL` directly. For production, create a Hyperdrive configuration for the same database in the Cloudflare dashboard, uncomment the `HYPERDRIVE` block in `wrangler.jsonc`, and insert its configuration ID. AccessHub automatically prefers `HYPERDRIVE.connectionString` when the binding exists and falls back to `DATABASE_URL` otherwise.

AccessHub keeps PostgreSQL as its source of truth and uses a cache-disabled Hyperdrive configuration for every authoritative read and write. Authentication, permissions, API keys, billing balances, gateway allowance checks, and administrator settings all require read-after-write consistency. Hyperdrive does not invalidate a cached `SELECT` after a write, so SQL query caching must remain disabled on this binding.

```bash
# Create the strong-consistency database configuration
pnpm exec wrangler hyperdrive create accesshub-db \
  --connection-string="<DATABASE_CONNECTION_STRING>" \
  --caching-disabled

# Or convert an existing configuration
pnpm exec wrangler hyperdrive update <HYPERDRIVE_CONFIG_ID> \
  --caching-disabled

# Verify that `caching.disabled` is true
pnpm exec wrangler hyperdrive get <HYPERDRIVE_CONFIG_ID>
```

Cache-tolerant read models use Workers KV through an explicit cache-aside layer. Create a namespace and bind it separately:

```bash
pnpm exec wrangler kv namespace create ACCESSHUB_CACHE
```

```jsonc
"kv_namespaces": [
  { "binding": "ACCESSHUB_CACHE", "id": "<KV_NAMESPACE_ID>" }
]
```

The initial cached read model is the authenticated user-facing service/API catalog. Permission resolution remains a fresh database read, and the gateway always revalidates permissions and allowance against PostgreSQL. Administrator service and API mutations invalidate the catalog key after the database write. KV failures fall back to PostgreSQL and never block a successful command.

Workers KV is eventually consistent, so cached catalogs may briefly show old descriptive data in another region after invalidation. Do not store sessions, API keys, entitlements, balances, usage, redemption state, webhook idempotency, administrator detail responses, or service credentials in KV. HTTP `Cache-Control` headers do not control Hyperdrive's SQL query cache or Workers KV.

## 4. Configure commerce orchestration

Commerce runs in the separate `accesshub-commerce` Worker. PostgreSQL remains the source of truth; Queue buffers provider events, while Workflows execute order fulfillment and subscription-period reconciliation.

Create the primary queue and its dead-letter queue once:

```bash
pnpm exec wrangler queues create accesshub-commerce-events
pnpm exec wrangler queues create accesshub-commerce-events-dlq
```

These commands use the account's default retention period. On a plan that supports longer retention, update it explicitly with `wrangler queues update <name> --message-retention-period-secs=<seconds>`.

Generate one strong random `COMMERCE_INTERNAL_SECRET` locally, then enter the same value into both interactive prompts. Do not paste it into chat or commit it:

```bash
openssl rand -base64 48
pnpm exec wrangler secret put COMMERCE_INTERNAL_SECRET --config dist/server/wrangler.json
pnpm exec wrangler secret put COMMERCE_INTERNAL_SECRET --config workers/commerce/wrangler.jsonc
```

The main `accesshub` Worker is only a Queue producer. The commerce Worker is the consumer and owns these durable processes:

- `accesshub-order-fulfillment`: normalizes the provider event, creates the local order/payment/codes, then delivers the private message.
- `accesshub-subscription-period`: sleeps until the redeemed subscription period ends, then rechecks the database before expiring it.
- `*/15 * * * *`: republishes pending Outbox records and reconciles any subscription whose expiry job was missed.

Queue and Workflow delivery are at-least-once. Database uniqueness constraints and deterministic Workflow IDs make order creation idempotent. A private-message timeout is recorded as `unknown` and is not blindly retried.

The Commerce Worker also consumes `accesshub-commerce-events-dlq` and persists each dead letter before acknowledging it. Administrators inspect and replay validated messages at `/admin/logs?tab=tasks`; malformed payloads remain visible but are not replayable.

## 5. Declare private upstream Workers

Service Bindings are deployment configuration, so a database row alone cannot create one. Add every private upstream to `wrangler.jsonc`:

```jsonc
"services": [
  { "binding": "IMAGE_API", "service": "image-api" },
  { "binding": "TEXT_API", "service": "text-api", "environment": "production" }
]
```

Then create or edit the corresponding service in `/admin/services`:

- Connection: `Cloudflare Worker Binding`
- Binding name: exactly `IMAGE_API` or `TEXT_API`
- API paths: paths understood by the target Worker, such as `/v1/generate`

Binding names are normalized to uppercase. If an enabled database service references a binding absent from the deployment, the gateway returns `503 upstream_binding_unavailable` and charges zero units. On Vercel or ordinary Node.js, Worker Binding services intentionally return the same error; public HTTP services continue to work.

The target Worker does not need a public route. It must expose a standard `fetch()` handler and be in a Cloudflare account where the binding can be configured.

## 6. Build and deploy a preview

```bash
pnpm test
pnpm typecheck
pnpm build:vinext
pnpm deploy:vinext
pnpm deploy:commerce
```

After changing bindings in `wrangler.jsonc`, rebuild before deploying because vinext generates the final Worker configuration in `dist/server/wrangler.json`.

Validate these paths on the `workers.dev` preview URL:

1. GitHub login, logout, session refresh, and administrator routing.
2. Dashboard, account center, API-key creation, and default API-key retrieval.
3. One free API and one billable API through both HTTP and Worker Binding transports.
4. Upstream timeout/non-200 behavior and the rule that only HTTP 200 consumes usage.
5. Redeem-code fulfillment, Afdian webhook idempotency, Queue/Workflow progress, DLQ behavior, and private-message delivery.
6. Password reset and verification email through the configured HTTPS email transport (Resend or Mailjet).

### Production Git builds

Cloudflare Workers Builds owns production deployment; GitHub Actions remains the
verification-only CI. Connect the same `lc-cn/AccessHub` repository to both Workers:

| Worker | Root directory | Build command | Deploy command |
| --- | --- | --- | --- |
| `accesshub` | `/` | `pnpm run build:vinext` | `pnpm db:migrate && pnpm exec wrangler deploy --config dist/server/wrangler.json` |
| `accesshub-commerce` | `/workers/commerce` | `pnpm --dir ../.. exec tsc --noEmit -p workers/commerce/tsconfig.json` | `pnpm --dir ../.. run deploy:commerce` |

Use `master` as the production branch. Keep non-production branch builds disabled
until their preview bindings and secrets are provisioned. Configure
`NEXT_PUBLIC_AFDIAN_URL` as a build variable on `accesshub`; Commerce requires no
build-time secret. Apart from the database URL below, runtime secrets belong in
each Worker's Runtime variables and secrets section, not in Workers Builds or GitHub.

`pnpm db:migrate` applies the pending files under `drizzle/` before the new version
goes live, and a failure stops the deployment. It needs `DATABASE_URL` as an
encrypted build variable on `accesshub`, with a direct PostgreSQL address, because
builds cannot use the Hyperdrive binding. Keep the command out of the build command
and of non-production deploy commands, which would change the production database
from a preview.

The build variable belongs to the production build only. Any branch whose build can
read it can change the production database, so before adding it, confirm that
non-production branch builds are disabled for `accesshub`; if previews are needed, give
them a separate database. Each file runs in its own transaction and is recorded in
`schema_migrations`.

Before the first deployment with this command, check what it will do:

```bash
DATABASE_URL=postgresql://... pnpm db:migrate --status
```

It only accepts a database that is at `0023` or later; see
[Database integrity rollout](database-integrity.md#fresh-databases-the-baseline).

## 7. Cut over the production domain

`wrangler.jsonc` declares Worker routes for `l2cl.link/*` and `www.l2cl.link/*`.
Both hostnames keep their existing proxied DNS records, and the Worker answers
before a request reaches the previous host. **Merging that configuration to
`master` is the cutover.** The records must stay proxied; an unproxied record
bypasses the Worker.

Before merging:

1. Turn off non-production branch builds for `accesshub` under Settings > Builds.
   They run unmerged code with production secrets, and they upload versions that
   are not deployed, which can make Wrangler refuse to edit secrets. Then let a
   `master` build finish, so that the latest version is the deployed one. If the
   next step still reports that the latest version is not deployed, redeploy
   `master` and repeat it. Do not deploy a version created by
   `wrangler versions secret`: it may contain unmerged code.
2. Copy the settings of the running Node deployment to the Worker. Sessions,
   two-factor secrets and stored upstream credentials only stay valid if
   `BETTER_AUTH_SECRET` and `SERVICE_CREDENTIALS_KEY` are identical, and Commerce
   commands need the same `COMMERCE_INTERNAL_SECRET`. The script prints names only:

   ```bash
   ssh <HOST> 'sudo cat /etc/accesshub/web.env' | node scripts/sync-worker-secrets.mjs --dry-run
   ssh <HOST> 'sudo cat /etc/accesshub/web.env' | node scripts/sync-worker-secrets.mjs
   ```

   If the Node deployment uses a database on its own host, the script stops. Either
   move that data first, or accept leaving it behind and run the script with
   `--keep-database`. The Worker then keeps its own database, together with
   `BETTER_AUTH_SECRET` and `SERVICE_CREDENTIALS_KEY`, which decrypt data stored there.
3. Without `--keep-database`, compare the database it prints with
   `pnpm exec wrangler hyperdrive get <ID>`. They must be the same database. In
   either case, migrations must be applied through `0023`.
   With `--keep-database`, the Worker database may hold older state. Before the
   cutover, `outbox_events` must have no `pending`, `failed` or `publishing` rows,
   because the Commerce schedule delivers them again, and the administrators must
   all be accounts you recognise. Afterwards, void API keys and redeem codes that
   were revoked or used on the previous host.
4. Open `/api/health` and `/login` on the Worker's `workers.dev` address.
5. Write down the current DNS records of both hostnames for rollback.

After merging, wait for both Workers Builds checks, then:

1. `https://l2cl.link/api/health` returns `200`; `www.l2cl.link` redirects to it.
2. Sign in with ProfileHub, load `/dashboard`, and request one email code.
3. Call one QQSign API. The `QQSIGN` binding uses the existing `qsign` Worker. Its
   sessions are separate from the native process, so clients may need to
   `/register` again.
4. Confirm `commerce.subscription_reconciliation.completed` in the Commerce log
   within 15 minutes.
5. Stop `accesshub-web` on the previous host but keep its files. Otherwise the old
   release stays reachable on `origin-accesshub.l2cl.link` and keeps writing to
   its own database.
6. Set `workers_dev` to `false` in `wrangler.jsonc`: firewall rules for `l2cl.link`
   do not protect that address.

The callback and webhook URLs do not change. For rollback and for retiring the
previous host, see [oracle-deployment.md](./oracle-deployment.md).

Production CI/CD and incident handling are documented in [operations-runbook.md](operations-runbook.md). The application still includes Vercel Analytics for migration compatibility. It is not part of the Cloudflare transport path; replace it with Cloudflare Web Analytics after cutover if production analytics are required.


`0022_service_api_methods.sql` 将旧 API 的单个 `method` 回填到新 `methods` 数组。部署新代码前先执行此迁移；同一个 API 编码与网关路径可以配置多个 HTTP 方法，未配置的方法仍由网关返回 405，并在 `Allow` 响应头列出可用方法。配置的路径、参数、单次计费和上游鉴权对这些方法共用；Body 参数只在非 GET 请求中校验和转发。

`0023_service_api_contract.sql` adds optional service Markdown introductions and API Accept / JSON request-body examples. Apply it before deploying code that reads these fields.
