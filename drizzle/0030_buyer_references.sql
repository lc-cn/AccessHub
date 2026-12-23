-- One unguessable reference per user, sent along to the payment provider when a
-- purchase starts here, so that the paid order names its buyer. The previous
-- application version keeps working after this migration is applied.

CREATE TABLE "buyer_references" (
  "userId" text PRIMARY KEY,
  "reference" text NOT NULL UNIQUE,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "buyer_references_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE
);
