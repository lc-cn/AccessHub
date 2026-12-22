-- Plans can belong to one project or be shared by all of them, services can
-- belong to a project, and holding two plans can raise the quota of one.
-- Existing plans stay shared and existing services stay without a project, so
-- access and allowances do not change. The previous application version keeps
-- working after this migration is applied.

ALTER TABLE "subscription_plans"
  ADD COLUMN "projectId" text,
  ADD CONSTRAINT "subscription_plans_project_fk" FOREIGN KEY ("projectId") REFERENCES "projects"("id"),
  DROP CONSTRAINT "subscription_plans_name_key";
DROP INDEX "subscription_plans_rank_unique";
DROP INDEX "subscription_plans_single_default_unique";
CREATE UNIQUE INDEX "subscription_plans_name_unique" ON "subscription_plans" (COALESCE("projectId", ''), "name");
CREATE UNIQUE INDEX "subscription_plans_rank_unique" ON "subscription_plans" (COALESCE("projectId", ''), "rank");
CREATE UNIQUE INDEX "subscription_plans_single_default_unique" ON "subscription_plans" (COALESCE("projectId", '')) WHERE "isDefault" = true;

ALTER TABLE "api_services"
  ADD COLUMN "projectId" text,
  ADD CONSTRAINT "api_services_project_fk" FOREIGN KEY ("projectId") REFERENCES "projects"("id");

CREATE TABLE "plan_bonuses" (
  "id" text PRIMARY KEY,
  "planId" text NOT NULL,
  "withPlanId" text NOT NULL,
  "percent" integer NOT NULL,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "plan_bonuses_plan_fk" FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id") ON DELETE CASCADE,
  CONSTRAINT "plan_bonuses_with_plan_fk" FOREIGN KEY ("withPlanId") REFERENCES "subscription_plans"("id") ON DELETE CASCADE,
  CONSTRAINT "plan_bonuses_distinct_plans" CHECK ("planId" <> "withPlanId"),
  CONSTRAINT "plan_bonuses_percent_valid" CHECK ("percent" BETWEEN 1 AND 1000)
);
CREATE UNIQUE INDEX "plan_bonuses_unique" ON "plan_bonuses" ("planId", "withPlanId");
