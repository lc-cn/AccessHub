-- ProfileHub reports when it disables an account. The time is kept on the linked
-- identity until the user signs in with ProfileHub again. Existing identities are
-- not disabled, and the previous application version keeps working after this
-- migration is applied.

ALTER TABLE "account" ADD COLUMN "disabledAt" timestamp;
CREATE INDEX "account_disabled_user_idx" ON "account" ("userId") WHERE "disabledAt" IS NOT NULL;
