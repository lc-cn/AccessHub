-- One unguessable reference per user, sent along to the payment provider when a
-- purchase starts here, so that the paid order names its buyer. The previous
-- application version keeps working after this migration is applied.

CREATE TABLE "buyer_references" (
  "userId" text PRIMARY KEY,
  "reference" text NOT NULL UNIQUE,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "buyer_references_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE
);

-- Who started the purchase here. It gives no access to the order: "userId" is its owner.
ALTER TABLE "orders" ADD COLUMN "startedBy" text;
ALTER TABLE "orders" ADD CONSTRAINT "orders_started_by_fk" FOREIGN KEY ("startedBy") REFERENCES "user"("id") ON DELETE SET NULL;
CREATE INDEX "orders_started_by_idx" ON "orders" ("startedBy", "createdAt") WHERE "startedBy" IS NOT NULL;
