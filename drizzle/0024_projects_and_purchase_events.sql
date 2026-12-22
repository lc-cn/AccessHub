-- Projects that receive purchase events, SKUs fulfilled by those projects, and
-- the per-project event log. Additive: existing rows keep their meaning, and the
-- previous application version keeps working after this migration is applied.
-- Apply it before deploying code that depends on it.

CREATE TABLE "projects" (
  "id" text PRIMARY KEY,
  "code" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "webhookUrl" text,
  "tokenHash" text,
  "tokenPrefix" text,
  "signingSecretEncrypted" text,
  "enabled" boolean NOT NULL DEFAULT true,
  "lastEventSequence" integer NOT NULL DEFAULT 0,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "projects_code_valid" CHECK ("code" ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
  CONSTRAINT "projects_credentials_valid" CHECK (("tokenHash" IS NULL) = ("signingSecretEncrypted" IS NULL))
);
CREATE UNIQUE INDEX "projects_token_hash_unique" ON "projects" ("tokenHash");

CREATE TABLE "project_events" (
  "id" text PRIMARY KEY,
  "projectId" text NOT NULL,
  "sequence" integer NOT NULL,
  "type" text NOT NULL,
  "grantId" text NOT NULL,
  "data" jsonb NOT NULL,
  "deliveryStatus" text NOT NULL DEFAULT 'pending',
  "deliveryAttempts" integer NOT NULL DEFAULT 0,
  "nextAttemptAt" timestamp,
  "claimedAt" timestamp,
  "deliveredAt" timestamp,
  "lastError" text,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "project_events_type_valid" CHECK ("type" IN ('purchase.completed', 'purchase.revoked')),
  CONSTRAINT "project_events_delivery_status_valid" CHECK ("deliveryStatus" IN ('pending', 'delivering', 'delivered', 'failed', 'pull_only')),
  CONSTRAINT "project_events_project_fk" FOREIGN KEY ("projectId") REFERENCES "projects"("id")
);
CREATE UNIQUE INDEX "project_events_sequence_unique" ON "project_events" ("projectId", "sequence");
CREATE UNIQUE INDEX "project_events_grant_type_unique" ON "project_events" ("projectId", "grantId", "type");
CREATE INDEX "project_events_dispatch_idx" ON "project_events" ("deliveryStatus", "nextAttemptAt");

ALTER TABLE "skus"
  ADD COLUMN "projectId" text,
  ADD COLUMN "externalProduct" text,
  DROP CONSTRAINT "skus_kind_valid",
  DROP CONSTRAINT "skus_payload_valid";
ALTER TABLE "skus"
  ADD CONSTRAINT "skus_kind_valid" CHECK ("kind" IN ('plan', 'credits', 'external')),
  ADD CONSTRAINT "skus_payload_valid" CHECK (
    ("kind" = 'plan' AND "planId" IS NOT NULL AND "credits" IS NULL AND "projectId" IS NULL AND "externalProduct" IS NULL)
    OR ("kind" = 'credits' AND "planId" IS NULL AND "credits" > 0 AND "projectId" IS NULL AND "externalProduct" IS NULL)
    OR ("kind" = 'external' AND "planId" IS NULL AND "credits" IS NULL AND "projectId" IS NOT NULL AND "externalProduct" IS NOT NULL
      AND "durationUnit" = 'month' AND "durationValue" > 0)
  ),
  ADD CONSTRAINT "skus_project_fk" FOREIGN KEY ("projectId") REFERENCES "projects"("id");

-- 0006 renamed the kind 'group' to 'plan' but left the old default behind, and an
-- order that omits its status must never be stored as paid.
ALTER TABLE "redeem_codes" ALTER COLUMN "kind" SET DEFAULT 'plan';
ALTER TABLE "orders" ALTER COLUMN "status" SET DEFAULT 'pending';

-- A project product is copied to the code when it is issued, so changing the SKU
-- later does not change what an already sold code delivers.
ALTER TABLE "redeem_codes"
  ADD COLUMN "skuId" text,
  ADD COLUMN "projectId" text,
  ADD COLUMN "externalProduct" text,
  DROP CONSTRAINT "redeem_codes_kind_valid",
  DROP CONSTRAINT "redeem_codes_payload_valid";
ALTER TABLE "redeem_codes"
  ADD CONSTRAINT "redeem_codes_kind_valid" CHECK ("kind" IN ('plan', 'credits', 'external')),
  ADD CONSTRAINT "redeem_codes_payload_valid" CHECK (
    ("kind" = 'plan' AND "planId" IS NOT NULL AND "credits" IS NULL)
    OR ("kind" = 'credits' AND "planId" IS NULL AND "credits" > 0)
    OR ("kind" = 'external' AND "planId" IS NULL AND "credits" IS NULL AND "skuId" IS NOT NULL
      AND "projectId" IS NOT NULL AND "externalProduct" IS NOT NULL
      AND "durationUnit" = 'month' AND "durationValue" > 0)
  ),
  ADD CONSTRAINT "redeem_codes_sku_fk" FOREIGN KEY ("skuId") REFERENCES "skus"("id"),
  ADD CONSTRAINT "redeem_codes_project_fk" FOREIGN KEY ("projectId") REFERENCES "projects"("id");
