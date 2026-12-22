-- The address customers open to use a project, shown after they redeem one of
-- its products. Empty for existing projects. The previous application version
-- keeps working after this migration is applied.

ALTER TABLE "projects" ADD COLUMN "siteUrl" text;
