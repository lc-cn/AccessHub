-- The ProfileHub role codes of a linked identity, and when ProfileHub last
-- confirmed them. They only decide who is an administrator when
-- PROFILEHUB_ADMIN_ROLE is set; otherwise "user"."role" still does, and it is
-- never changed by this. The previous application version keeps working after
-- this migration is applied.

ALTER TABLE "account" ADD COLUMN "roleCodes" jsonb;
ALTER TABLE "account" ADD COLUMN "rolesCheckedAt" timestamp;
