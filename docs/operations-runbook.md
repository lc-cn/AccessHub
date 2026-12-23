# AccessHub production runbook

## Release

Production deploys are owned by Cloudflare Workers Builds. Both Workers are
connected to `lc-cn/AccessHub`, listen to `master`, and deploy independently after a
push:

- `accesshub` builds from the repository root and requires the public build
  variable `NEXT_PUBLIC_AFDIAN_URL`;
- `accesshub-commerce` uses `/workers/commerce` as its root directory, runs the
  Commerce TypeScript check, and deploys with `pnpm run deploy:commerce` from the
  repository root.

GitHub Actions runs `.github/workflows/ci.yml` only; it verifies tests and types
but does not hold Cloudflare credentials or deploy production. Runtime secrets
remain managed in each Worker's Cloudflare settings.

The `accesshub` deploy command applies pending migrations before the new version goes
live; see [Production Git builds](cloudflare-deployment.md#production-git-builds).
Migrations must keep the running version working, because it serves requests until
the deployment finishes.

## Health checks after a release

1. `/login` returns `200`, and `/api/health` returns `200` with `{"status":"ok"}`.
2. Unauthenticated `/api/dashboard` returns `401`.
3. Sign in and load `/dashboard`, `/services`, and `/account/security`.
4. Invoke one free and one billable endpoint. A failed call must never charge usage. A successful one charges according to the API's own rule: only `200`, or any `2xx`. APIs that existed before migration 0032 use only `200` until an administrator changes them.
5. Confirm both Cloudflare Workers Builds checks succeeded for the expected commit.

## Suspend a user

ProfileHub decides whether an account can sign in. Suspending a user in AccessHub only
pauses their API calls and redemptions: open the user under `/admin/users`, choose
暂停使用 at the end of 概览, and enter a reason. This needs a recent sign-in at ProfileHub.

- The gateway answers `403 user_suspended`. New API keys are refused as well.
- Redeeming is refused and the code stays unused.
- API keys, plans, Credits, and orders are kept, so 恢复使用 restores integrations.
  Plans keep expiring meanwhile. Revoke a leaked key separately before resuming.
- Downstream projects see `suspended: true` with no plans or permissions when they
  query entitlements. Completed purchases are not revoked and no event is sent.

## Administrators cannot sign in

ProfileHub is the only way to sign in. Sessions that already exist keep working, and
API keys do not depend on it. Find the cause first:

1. **ProfileHub is down or misconfigured** (nobody can sign in). Check
   `https://profile.l2cl.link/api/health` and the `PROFILEHUB_*` secrets of the
   `accesshub` Worker; `Discovery fetch failed` in its log means it cannot reach
   ProfileHub. If this started after `PROFILEHUB_ADMIN_ROLE` was set, delete that
   variable: sign-in works again and the local administrators are back.
2. **Only the administrator is affected.** Recover the password or second factor in
   ProfileHub. If the account there is lost, create a new one and
   [link it by hand](#link-an-account-by-hand).
3. **ProfileHub cannot be repaired soon.** Roll the `accesshub` Worker back to the
   last version that had its own sign-in methods. This works while the old columns
   and tables exist and the Worker still has its `GITHUB_*` and `SMTP_*` secrets, so
   do not delete either before deciding to give up this way back.

### Link an account by hand

For an administrator, or a user whose email differs or is unverified. **Confirm first
that the person owns the AccessHub account**, for example by an Afdian order only they
can name; the same email address is not proof. Take the user ID from the page of the
AccessHub user, and the `sub` from the user in ProfileHub. Then run this against the production database:

```sql
BEGIN;
-- The first must return the expected person. The second shows what will be replaced.
SELECT id, name, role FROM "user" WHERE id = '<USER_ID>';
SELECT "userId", "accountId", "disabledAt" FROM account
WHERE "providerId" = 'profilehub' AND ("accountId" = '<SUB>' OR "userId" = '<USER_ID>');

DELETE FROM session WHERE "userId" IN (
  SELECT "userId" FROM account WHERE "providerId" = 'profilehub' AND "accountId" = '<SUB>'
  UNION SELECT '<USER_ID>');
DELETE FROM account WHERE "providerId" = 'profilehub' AND ("accountId" = '<SUB>' OR "userId" = '<USER_ID>');
INSERT INTO account (id, "accountId", "providerId", "userId")
VALUES (gen_random_uuid()::text, '<SUB>', 'profilehub', '<USER_ID>');
INSERT INTO activity_logs (id, action, "resourceType", "resourceId", detail)
VALUES (gen_random_uuid()::text, 'account.identity.linked', 'account', '<USER_ID>', '<REASON>');
COMMIT;
```

Stop with `ROLLBACK` if `disabledAt` is set on any row: that account was disabled in
ProfileHub and has to be restored there; replacing the row would undo it. While
`PROFILEHUB_ADMIN_ROLE` is set, an administrator also needs that role in ProfileHub. If the person had already signed in, the empty account they
got stays without a sign-in; it holds only what was added to it since.

## Alerts

Create Cloudflare notifications or external log alerts for:

- main Worker 5xx rate and p95 latency;
- Commerce Worker exceptions;
- Queue backlog and messages written to `accesshub-commerce-events-dlq`;
- `commerce.queue.retry_scheduled`, `commerce.order_workflow.*`, and
  `commerce.subscription_reconciliation.failed` structured events;
- database connection failures and `upstream_binding_unavailable` responses.

Logs are retained by Workers Observability. Traces sample 5% of main Worker
requests and 10% of Commerce invocations; logs retain 100%. Query strings are
redacted because the legacy Afdian webhook can carry a token in its URL.

## Queue and Workflow incident handling

Do not blindly replay a message until the database has been inspected. Queue and
Workflow delivery is at-least-once; order creation is idempotent, but an external
private-message request can have an unknown outcome.

1. Locate the `provider_events` row by external order number.
2. Inspect its related `orders`, `redeem_codes`, `outbox_events`, and
   `external_effect_attempts` rows.
3. If `deliveryStatus = 'unknown'`, verify the Afdian conversation before taking
   any action. A timeout is not proof that the message failed.
4. Replay only after establishing that the previous external effect did not occur.
5. Record every manual decision in `activity_logs`.

The Commerce Worker consumes its DLQ and persists each message in
`commerce_dead_letters` before acknowledging it. Use 运行记录 → 失败任务
(`/admin/logs?tab=tasks`) to inspect the durable record. Only structurally valid messages are replayable; replay is a
manual, audited action and a record can be replayed only once. If persistence is
unavailable, the DLQ consumer retries instead of acknowledging the message.

## Rollback

Use the Cloudflare dashboard or Wrangler versions commands to restore the previous
known-good Worker version. Roll back the main and Commerce Workers independently.
Database migrations are forward-only: fix data and deploy a corrective migration;
do not drop a newly added integrity constraint during an incident unless it is
proven to reject valid production writes.

Once a project plan has been sold or granted, do not restore a version from before
plan scopes: that code ignores the scope and would honour the plan everywhere. Deploy
a corrective version instead.

## Afdian orders

An order callback only starts the process. AccessHub then reads the order from
Afdian's `query-order` API and uses that answer for the buyer, amount, months and
products. This needs `AFDIAN_USER_ID` and `AFDIAN_ADMIN_TOKEN`, the same
credentials that send redemption messages.

An order that cannot be confirmed grants nothing. Its event shows `failed` with
the reason. For 7 days after it was received, the 15-minute Commerce schedule
retries it, together with orders interrupted while `processing` and private
messages that definitely failed. A message with an `unknown` outcome is never
sent again automatically.

Older orders, and orders that failed because a product had no mapping, need an
administrator: fix the cause, then choose 重新处理 on the order, or on
the event under 订单 → 付款通知. This
checks the order with Afdian again and cannot grant it twice. Prefer it to
replaying a dead letter, which can be done only once.
