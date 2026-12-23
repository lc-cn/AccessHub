-- Limits wrong redeem codes per user, and keeps a project's replaced
-- credentials valid for a while. The previous application version keeps working
-- after this migration is applied, but does not accept replaced credentials.

CREATE TABLE "redeem_attempts" (
  "userId" text PRIMARY KEY,
  "windowStartedAt" timestamp NOT NULL,
  "misses" integer NOT NULL,
  CONSTRAINT "redeem_attempts_misses_valid" CHECK ("misses" >= 0),
  CONSTRAINT "redeem_attempts_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE
);

CREATE TABLE "project_replaced_credentials" (
  "id" text PRIMARY KEY,
  "projectId" text NOT NULL,
  "tokenHash" text NOT NULL UNIQUE,
  "tokenPrefix" text,
  "signingSecretEncrypted" text NOT NULL,
  "replacedAt" timestamp NOT NULL DEFAULT now(),
  "expiresAt" timestamp NOT NULL,
  CONSTRAINT "project_replaced_credentials_project_fk" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE
);
CREATE INDEX "project_replaced_credentials_project_idx" ON "project_replaced_credentials" ("projectId", "expiresAt");
