# Oracle Web deployment (being retired)

From 2026-09-28 the Web application ran as a Node.js process behind Caddy on an
Oracle host, with the `accesshub-edge` Worker bridging ProfileHub and the Commerce
Queue. Production is moving back to the `accesshub` Worker, following
[Cloudflare cutover](./cloudflare-deployment.md#7-cut-over-the-production-domain).
Do not publish new releases to the Oracle host. Stop `accesshub-web` once the
checks after the cutover pass; start it again only for a rollback.

Until the Worker has been accepted in production, keep these unchanged, because
rollback needs them: the files of the `accesshub-web` service and `/etc/accesshub/web.env`, the
Caddy routes for `l2cl.link`, `www.l2cl.link` and `origin-accesshub.l2cl.link`, the
`accesshub-edge` Worker, and the native QQSign process.

## Rollback to Oracle

Use this only when restoring an earlier Worker version does not help. The Oracle
release is older: new Afdian orders fail to be stored there, and it lacks the
security fixes made since. It also uses its own database, so accounts and orders
created on the Worker do not appear there. Limit the time spent on it.

1. Start `accesshub-web`. In Cloudflare, remove the `l2cl.link` and `www.l2cl.link` custom domains from
   the `accesshub` Worker. Add proxied A records for both, pointing to the Oracle
   host, as they were before the cutover.
2. Revert the cutover commit on `master`. Otherwise the next merge moves the
   domains to the Worker again. The revert also points the `ACCESSHUB` binding of
   `accesshub-commerce` back to `accesshub-edge`.
3. Check `/login`, one QQSign call and one Commerce scheduled run.

## Retirement

After the Worker has run without problems for the agreed period, and with the
owner's approval, for AccessHub only:

1. Disable `accesshub-web`. Remove its Caddy routes and the
   `origin-accesshub.l2cl.link` DNS record.
2. Delete `/etc/accesshub/web.env` and the old release directories. Rotate
   `COMMERCE_INTERNAL_SECRET` in both Workers, since the host held it. Keep the
   host's own AccessHub database: it is the only record of orders placed there.
   Deleting it, or rotating its password, needs the owner's separate approval.
3. Stop the native QQSign process once no other client calls it, and remove its
   firewall rule.
4. Delete the `accesshub-edge` Worker, then remove `workers/edge`, the bridge code
   in `lib/platform-bindings.ts`, `build:oracle` and this document.

Caddy and the other services on those hosts are not part of this retirement.
