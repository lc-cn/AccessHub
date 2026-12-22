# Database integrity rollout

Migration `drizzle/0018_relational_integrity.sql` adds foreign keys and checks as
`NOT VALID`. PostgreSQL enforces them for new rows immediately but does not scan
historical rows while the migration is installed.

## 1. Audit historical data

Run these checks against production before validating constraints. Every query
must return zero.

```sql
SELECT count(*) FROM "session" s LEFT JOIN "user" u ON u.id = s."userId" WHERE u.id IS NULL;
SELECT count(*) FROM "account" a LEFT JOIN "user" u ON u.id = a."userId" WHERE u.id IS NULL;
SELECT count(*) FROM "orders" o LEFT JOIN "skus" s ON s.id = o."skuId" WHERE o."skuId" IS NOT NULL AND s.id IS NULL;
SELECT count(*) FROM "payments" p LEFT JOIN "orders" o ON o.id = p."orderId" WHERE o.id IS NULL;
SELECT count(*) FROM "subscriptions" s LEFT JOIN "subscription_plans" p ON p.id = s."planId" WHERE p.id IS NULL;
SELECT count(*) FROM "service_apis" a LEFT JOIN "api_services" s ON s.id = a."serviceId" WHERE s.id IS NULL;
SELECT count(*) FROM "plan_permission_grants" g LEFT JOIN "subscription_plans" p ON p.id = g."planId" WHERE p.id IS NULL;
SELECT count(*) FROM "plan_permission_grants" g LEFT JOIN "permissions" p ON p.id = g."permissionId" WHERE p.id IS NULL;
```

Also check that there is at most one default plan and that plan ranks are unique:

```sql
SELECT count(*) FROM "subscription_plans" WHERE "isDefault" = true;
SELECT "rank", count(*) FROM "subscription_plans" GROUP BY "rank" HAVING count(*) > 1;
```

## 2. Install the migration

Apply `0018_relational_integrity.sql` during a low-traffic window. The two unique
indexes scan `subscription_plans`; this table is expected to remain small.

## 3. Validate constraints

After the audit is clean, list unvalidated constraints:

```sql
SELECT conrelid::regclass AS table_name, conname
FROM pg_constraint
WHERE NOT convalidated
ORDER BY 1, 2;
```

Validate each returned constraint in a maintenance window:

```sql
ALTER TABLE "session" VALIDATE CONSTRAINT "session_user_fk";
```

`VALIDATE CONSTRAINT` uses a lighter lock than creating the constraint and does
not stop ordinary reads and writes for the duration of the historical scan.

## Fresh databases: the baseline

The steps above apply to a database that predates migration `0018`. A new, empty
database does not replay the incremental files, because `0001` alters tables that
were never created in this repository. Initialise it once with:

```bash
DATABASE_URL=postgresql://... pnpm db:init
```

`scripts/db-init.mjs` runs `drizzle/baseline/schema.sql` in one transaction. It
refuses to run when the target schema already contains any table, and it never
drops or alters existing objects. All constraints are created already validated,
so sections 1 to 3 are not needed. The command is manual and is not part of any
deploy.

The first line of the baseline, `baseline-through`, names the last migration it
includes. `pnpm db:migrate` applies later files in order and records them in
`schema_migrations`. A database that was maintained by hand has no such table yet;
the command recognises one that is at `0023` and continues from there. If a later
file was already applied by hand, name it once with `--applied-through=<file>`.

The baseline seeds the `psp-afdian` payment provider and nothing else. Create the
first subscription plan in the admin console; it becomes the default plan. Until
then, billable gateway calls return `403 access_policy_missing`.

Keep the database time zone at UTC. Columns are `timestamp` without time zone,
the application reads them as UTC, and defaults such as `now()` use the session
time zone. `db:init` prints a warning when the zone has another offset.

### When you add a migration

Do not write `BEGIN` or `COMMIT` in the file; `db:migrate` runs it in a transaction.
Update all three in the same change:

1. the new `drizzle/NNNN_*.sql` file;
2. `drizzle/baseline/schema.sql`, including its `baseline-through` line;
3. `lib/db/schema.ts`, when the change is visible to the application.

`pnpm test:integration` fails otherwise. It needs `TEST_DATABASE_URL`, creates
randomly named schemas in that database and drops them afterwards. It compares
the baseline with `lib/db/schema.ts`, and with the result of running every
migration on top of `tests/integration/legacy-schema.sql`. That fixture is a
reconstruction of the tables that existed before `0001`, so objects added by hand
to an existing deployment are not covered.

Differences that already exist between the migrations and `lib/db/schema.ts` are
listed in `KNOWN_DIFFERENCES` in `tests/integration/baseline.test.ts`. The
baseline follows the migrations in these cases.
