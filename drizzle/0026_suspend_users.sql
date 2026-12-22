-- An administrator can pause the API calls and redemptions of a user. Existing
-- users are not suspended, and the previous application version keeps working
-- after this migration is applied.

ALTER TABLE "user" ADD COLUMN "suspendedAt" timestamp;
