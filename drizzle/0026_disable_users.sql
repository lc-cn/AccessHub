-- An administrator can disable a user. Existing users stay enabled, and the
-- previous application version keeps working after this migration is applied.

ALTER TABLE "user" ADD COLUMN "disabledAt" timestamp;
