-- baseline-through: 0032_service_api_charge_rule.sql
--
-- AccessHub 空库基线：一次建出 drizzle/ 下全部增量迁移执行完之后的最终结构。
-- 这不是增量迁移，只能用于空数据库：
--   * 使用 `pnpm db:init` 执行（单事务；目标 schema 已有任何表时拒绝执行）。
--   * 已有数据的库使用 `pnpm db:migrate` 升级，不要运行本文件。
--   * 新增增量迁移时，必须同步修改本文件和首行的 baseline-through，
--     否则 `pnpm test:integration` 会失败。
-- 约束均直接以已验证状态创建（没有 NOT VALID）。文件内不写 BEGIN/COMMIT，由调用方控制事务。

-- 账号与会话 ---------------------------------------------------------------

CREATE TABLE "user" (
  "id" text PRIMARY KEY,
  "name" text NOT NULL,
  "email" text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL DEFAULT false,
  "image" text,
  "role" text NOT NULL DEFAULT 'user',
  "twoFactorEnabled" boolean NOT NULL DEFAULT false,
  "suspendedAt" timestamp,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "user_role_valid" CHECK ("role" IN ('user', 'admin'))
);

CREATE TABLE "session" (
  "id" text PRIMARY KEY,
  "expiresAt" timestamp NOT NULL,
  "token" text NOT NULL UNIQUE,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  "ipAddress" text,
  "userAgent" text,
  "userId" text NOT NULL,
  "strongAuthAt" timestamp,
  "strongAuthMethod" text,
  CONSTRAINT "session_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE
);

CREATE TABLE "account" (
  "id" text PRIMARY KEY,
  "accountId" text NOT NULL,
  "providerId" text NOT NULL,
  "userId" text NOT NULL,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamp,
  "refreshTokenExpiresAt" timestamp,
  "scope" text,
  "password" text,
  "disabledAt" timestamp,
  "roleCodes" jsonb,
  "rolesCheckedAt" timestamp,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "account_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "account_provider_account_unique" ON "account" ("providerId", "accountId");
CREATE INDEX "account_disabled_user_idx" ON "account" ("userId") WHERE "disabledAt" IS NOT NULL;

CREATE TABLE "verification" (
  "id" text PRIMARY KEY,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expiresAt" timestamp NOT NULL,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now()
);

CREATE TABLE "passkey" (
  "id" text PRIMARY KEY,
  "name" text,
  "publicKey" text NOT NULL,
  "userId" text NOT NULL,
  "credentialID" text NOT NULL,
  "counter" integer NOT NULL,
  "deviceType" text NOT NULL,
  "backedUp" boolean NOT NULL,
  "transports" text,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "aaguid" text,
  CONSTRAINT "passkey_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "passkey_credential_id_unique" ON "passkey" ("credentialID");
CREATE INDEX "passkey_user_idx" ON "passkey" ("userId");

CREATE TABLE "twoFactor" (
  "id" text PRIMARY KEY,
  "secret" text NOT NULL,
  "backupCodes" text NOT NULL,
  "userId" text NOT NULL,
  "verified" boolean NOT NULL DEFAULT true,
  "failedVerificationCount" integer NOT NULL DEFAULT 0,
  "lockedUntil" timestamp,
  CONSTRAINT "two_factor_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE
);
CREATE INDEX "two_factor_secret_idx" ON "twoFactor" ("secret");
CREATE INDEX "two_factor_user_idx" ON "twoFactor" ("userId");

CREATE TABLE "app_settings" (
  "key" text PRIMARY KEY,
  "value" text NOT NULL,
  "updatedAt" timestamp NOT NULL DEFAULT now()
);

CREATE TABLE "activity_logs" (
  "id" text PRIMARY KEY,
  "actorId" text,
  "action" text NOT NULL,
  "resourceType" text NOT NULL,
  "resourceId" text,
  "detail" text NOT NULL DEFAULT '',
  "createdAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "activity_logs_actor_fk" FOREIGN KEY ("actorId") REFERENCES "user"("id") ON DELETE SET NULL
);
CREATE INDEX "activity_logs_created_idx" ON "activity_logs" ("createdAt" DESC);

-- 订阅计划与权限 -----------------------------------------------------------

CREATE TABLE "projects" (
  "id" text PRIMARY KEY,
  "code" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "webhookUrl" text,
  "siteUrl" text,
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

CREATE TABLE "subscription_plans" (
  "id" text PRIMARY KEY,
  "projectId" text,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "rank" integer NOT NULL DEFAULT 0,
  "isDefault" boolean NOT NULL DEFAULT false,
  "rateLimit" integer NOT NULL DEFAULT 60,
  "dailyLimit" integer NOT NULL DEFAULT -1,
  "weeklyLimit" integer NOT NULL DEFAULT -1,
  "monthlyLimit" integer NOT NULL DEFAULT -1,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "subscription_plans_project_fk" FOREIGN KEY ("projectId") REFERENCES "projects"("id"),
  CONSTRAINT "subscription_plans_rank_valid" CHECK ("rank" >= 0),
  CONSTRAINT "subscription_plans_rate_limit_valid" CHECK ("rateLimit" = -1 OR "rateLimit" > 0),
  CONSTRAINT "subscription_plans_daily_limit_valid" CHECK ("dailyLimit" = -1 OR "dailyLimit" > 0),
  CONSTRAINT "subscription_plans_weekly_limit_valid" CHECK ("weeklyLimit" = -1 OR "weeklyLimit" > 0),
  CONSTRAINT "subscription_plans_monthly_limit_valid" CHECK ("monthlyLimit" = -1 OR "monthlyLimit" > 0),
  CONSTRAINT "subscription_plans_limits_valid"
    CHECK ("rateLimit" >= -1 AND "dailyLimit" >= -1 AND "weeklyLimit" >= -1 AND "monthlyLimit" >= -1)
);
CREATE UNIQUE INDEX "subscription_plans_single_default_unique" ON "subscription_plans" (COALESCE("projectId", '')) WHERE "isDefault" = true;
CREATE UNIQUE INDEX "subscription_plans_name_unique" ON "subscription_plans" (COALESCE("projectId", ''), "name");
CREATE UNIQUE INDEX "subscription_plans_rank_unique" ON "subscription_plans" (COALESCE("projectId", ''), "rank");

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

CREATE TABLE "permissions" (
  "id" text PRIMARY KEY,
  "code" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "permissions_code_valid" CHECK ("code" ~ '^[a-z][a-z0-9._-]{2,127}$')
);

CREATE TABLE "plan_permission_grants" (
  "id" text PRIMARY KEY,
  "planId" text NOT NULL,
  "permissionId" text NOT NULL,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "plan_permission_grants_unique" UNIQUE ("planId", "permissionId"),
  CONSTRAINT "plan_permission_grants_plan_fk" FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id") ON DELETE CASCADE,
  CONSTRAINT "plan_permission_grants_permission_fk" FOREIGN KEY ("permissionId") REFERENCES "permissions"("id") ON DELETE CASCADE
);
CREATE INDEX "plan_permission_grants_plan_idx" ON "plan_permission_grants" ("planId");
CREATE INDEX "plan_permission_grants_permission_idx" ON "plan_permission_grants" ("permissionId");

-- 商品、订单与订阅 ---------------------------------------------------------

CREATE TABLE "payment_providers" (
  "id" text PRIMARY KEY,
  "code" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "enabled" boolean NOT NULL DEFAULT true,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now()
);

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

CREATE TABLE "skus" (
  "id" text PRIMARY KEY,
  "code" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "kind" text NOT NULL,
  "planId" text,
  "credits" integer,
  "projectId" text,
  "externalProduct" text,
  "durationValue" integer NOT NULL DEFAULT 1,
  "durationUnit" text NOT NULL DEFAULT 'month',
  "active" boolean NOT NULL DEFAULT true,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "skus_kind_valid" CHECK ("kind" IN ('plan', 'credits', 'external')),
  CONSTRAINT "skus_duration_valid" CHECK ("durationValue" = -1 OR "durationValue" > 0),
  CONSTRAINT "skus_duration_unit_valid" CHECK ("durationUnit" IN ('day', 'month', 'quarter', 'year')),
  CONSTRAINT "skus_payload_valid" CHECK (
    ("kind" = 'plan' AND "planId" IS NOT NULL AND "credits" IS NULL AND "projectId" IS NULL AND "externalProduct" IS NULL)
    OR ("kind" = 'credits' AND "planId" IS NULL AND "credits" > 0 AND "projectId" IS NULL AND "externalProduct" IS NULL)
    OR ("kind" = 'external' AND "planId" IS NULL AND "credits" IS NULL AND "projectId" IS NOT NULL AND "externalProduct" IS NOT NULL
      AND "durationUnit" = 'month' AND "durationValue" > 0)
  ),
  CONSTRAINT "skus_plan_fk" FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id"),
  CONSTRAINT "skus_project_fk" FOREIGN KEY ("projectId") REFERENCES "projects"("id")
);

CREATE TABLE "provider_offer_mappings" (
  "id" text PRIMARY KEY,
  "providerId" text NOT NULL DEFAULT 'psp-afdian',
  "externalOfferType" text NOT NULL,
  "externalOfferId" text NOT NULL,
  "externalName" text NOT NULL DEFAULT '',
  "skuId" text NOT NULL,
  "unitsPerItem" integer NOT NULL DEFAULT 1,
  "enabled" boolean NOT NULL DEFAULT true,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "provider_offer_mappings_units_valid" CHECK ("unitsPerItem" BETWEEN 1 AND 1000),
  CONSTRAINT "provider_offer_mappings_provider_fk" FOREIGN KEY ("providerId") REFERENCES "payment_providers"("id"),
  CONSTRAINT "provider_offer_mappings_sku_fk" FOREIGN KEY ("skuId") REFERENCES "skus"("id")
);
CREATE UNIQUE INDEX "provider_offer_mappings_offer_unique" ON "provider_offer_mappings" ("providerId", "externalOfferType", "externalOfferId");
CREATE INDEX "provider_offer_mappings_enabled_idx" ON "provider_offer_mappings" ("providerId", "enabled");

CREATE TABLE "orders" (
  "id" text PRIMARY KEY,
  "providerId" text NOT NULL DEFAULT 'psp-afdian',
  "externalOrderId" text NOT NULL,
  "externalCustomerId" text,
  "externalOfferId" text,
  "externalOfferTitle" text NOT NULL DEFAULT '',
  "userId" text,
  "startedBy" text,
  "skuId" text,
  "status" text NOT NULL DEFAULT 'pending',
  "termMonths" integer NOT NULL DEFAULT 1,
  "amount" text NOT NULL DEFAULT '',
  "currency" text NOT NULL DEFAULT 'CNY',
  "deliveryStatus" text NOT NULL DEFAULT 'pending',
  "deliveryAttempts" integer NOT NULL DEFAULT 0,
  "deliveryAttemptedAt" timestamp,
  "deliveredAt" timestamp,
  "deliveryLastError" text,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "orders_term_months_valid" CHECK ("termMonths" > 0),
  CONSTRAINT "orders_status_valid" CHECK ("status" IN ('pending', 'paid', 'completed', 'canceled', 'refunded', 'failed')),
  CONSTRAINT "orders_delivery_status_valid" CHECK ("deliveryStatus" IN ('pending', 'sending', 'sent', 'failed', 'unknown', 'not_requested')),
  CONSTRAINT "orders_provider_fk" FOREIGN KEY ("providerId") REFERENCES "payment_providers"("id"),
  CONSTRAINT "orders_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL,
  CONSTRAINT "orders_started_by_fk" FOREIGN KEY ("startedBy") REFERENCES "user"("id") ON DELETE SET NULL,
  CONSTRAINT "orders_sku_fk" FOREIGN KEY ("skuId") REFERENCES "skus"("id") ON DELETE SET NULL
);
CREATE UNIQUE INDEX "orders_provider_external_unique" ON "orders" ("providerId", "externalOrderId") WHERE "externalOrderId" IS NOT NULL;
CREATE INDEX "orders_created_idx" ON "orders" ("createdAt" DESC);
CREATE INDEX "orders_started_by_idx" ON "orders" ("startedBy", "createdAt") WHERE "startedBy" IS NOT NULL;

CREATE TABLE "payments" (
  "id" text PRIMARY KEY,
  "orderId" text NOT NULL,
  "providerId" text,
  "externalPaymentId" text,
  "status" text NOT NULL,
  "amount" text NOT NULL DEFAULT '',
  "currency" text NOT NULL DEFAULT 'CNY',
  "paidAt" timestamp,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "payments_status_valid" CHECK ("status" IN ('pending', 'succeeded', 'failed', 'canceled', 'refunded')),
  CONSTRAINT "payments_order_fk" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE,
  CONSTRAINT "payments_provider_fk" FOREIGN KEY ("providerId") REFERENCES "payment_providers"("id")
);
CREATE INDEX "payments_order_idx" ON "payments" ("orderId");

CREATE TABLE "subscriptions" (
  "id" text PRIMARY KEY,
  "userId" text,
  "planId" text NOT NULL,
  "skuId" text,
  "providerId" text,
  "providerSubscriptionId" text,
  "status" text NOT NULL DEFAULT 'pending_activation',
  "currentPeriodStart" timestamp,
  "currentPeriodEnd" timestamp,
  "cancelAtPeriodEnd" boolean NOT NULL DEFAULT false,
  "canceledAt" timestamp,
  "endedAt" timestamp,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "subscriptions_status_valid"
    CHECK ("status" IN ('pending_activation', 'trialing', 'active', 'past_due', 'paused', 'canceled', 'expired')),
  CONSTRAINT "subscriptions_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL,
  CONSTRAINT "subscriptions_plan_fk" FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id"),
  CONSTRAINT "subscriptions_sku_fk" FOREIGN KEY ("skuId") REFERENCES "skus"("id") ON DELETE SET NULL,
  CONSTRAINT "subscriptions_provider_fk" FOREIGN KEY ("providerId") REFERENCES "payment_providers"("id")
);

CREATE TABLE "provider_events" (
  "id" text PRIMARY KEY,
  "providerId" text NOT NULL,
  "externalEventId" text NOT NULL,
  "type" text NOT NULL,
  "status" text NOT NULL DEFAULT 'received',
  "error" text,
  "rawPayload" text NOT NULL,
  "attemptCount" integer NOT NULL DEFAULT 0,
  "queuedAt" timestamp,
  "processingStartedAt" timestamp,
  "nextAttemptAt" timestamp,
  "workflowInstanceId" text,
  "processedAt" timestamp,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "provider_events_status_valid"
    CHECK ("status" IN ('received', 'queued', 'processing', 'workflow_started', 'processed', 'ignored', 'failed')),
  CONSTRAINT "provider_events_attempt_count_valid" CHECK ("attemptCount" >= 0),
  CONSTRAINT "provider_events_provider_fk" FOREIGN KEY ("providerId") REFERENCES "payment_providers"("id")
);
CREATE UNIQUE INDEX "provider_events_external_unique" ON "provider_events" ("providerId", "externalEventId", "type");
CREATE UNIQUE INDEX "provider_events_workflow_unique" ON "provider_events" ("workflowInstanceId") WHERE "workflowInstanceId" IS NOT NULL;
CREATE INDEX "provider_events_dispatch_idx" ON "provider_events" ("status", "nextAttemptAt", "createdAt");
CREATE INDEX "provider_events_created_idx" ON "provider_events" ("createdAt" DESC);

CREATE TABLE "subscription_events" (
  "id" text PRIMARY KEY,
  "subscriptionId" text NOT NULL,
  "type" text NOT NULL,
  "fromStatus" text,
  "toStatus" text NOT NULL,
  "providerEventId" text,
  "detail" text NOT NULL DEFAULT '',
  "createdAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "subscription_events_subscription_fk" FOREIGN KEY ("subscriptionId") REFERENCES "subscriptions"("id") ON DELETE CASCADE,
  CONSTRAINT "subscription_events_provider_event_fk" FOREIGN KEY ("providerEventId") REFERENCES "provider_events"("id") ON DELETE SET NULL
);
CREATE INDEX "subscription_events_subscription_idx" ON "subscription_events" ("subscriptionId", "createdAt" DESC);

-- 权益、兑换码、Credits 与用量 ---------------------------------------------

CREATE TABLE "plan_entitlements" (
  "id" text PRIMARY KEY,
  "userId" text NOT NULL,
  "planId" text NOT NULL,
  "subscriptionId" text,
  "startsAt" timestamp NOT NULL DEFAULT now(),
  "expiresAt" timestamp,
  "source" text NOT NULL DEFAULT 'default',
  "createdAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "plan_entitlements_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE,
  CONSTRAINT "plan_entitlements_plan_fk" FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id"),
  CONSTRAINT "plan_entitlements_subscription_fk" FOREIGN KEY ("subscriptionId") REFERENCES "subscriptions"("id") ON DELETE SET NULL
);

-- "kind" 的默认值 'group' 是 0006 改名时遗留的：它不满足下方的 CHECK，写入时必须显式给出 kind。
-- 这里如实保留，使新库与已迁移的旧库一致。
CREATE TABLE "redeem_codes" (
  "id" text PRIMARY KEY,
  "code" text NOT NULL UNIQUE,
  "kind" text NOT NULL DEFAULT 'plan',
  "planId" text,
  "credits" integer,
  "durationDays" integer NOT NULL DEFAULT 30,
  "durationValue" integer NOT NULL DEFAULT 30,
  "durationUnit" text NOT NULL DEFAULT 'day',
  "expiresAt" timestamp,
  "redeemedAt" timestamp,
  "redeemedBy" text,
  "orderId" text,
  "subscriptionId" text,
  "skuId" text,
  "projectId" text,
  "externalProduct" text,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "redeem_codes_kind_valid" CHECK ("kind" IN ('plan', 'credits', 'external')),
  CONSTRAINT "redeem_codes_duration_valid" CHECK ("durationValue" = -1 OR "durationValue" > 0),
  CONSTRAINT "redeem_codes_duration_unit_valid" CHECK ("durationUnit" IN ('day', 'month', 'quarter', 'year')),
  CONSTRAINT "redeem_codes_payload_valid" CHECK (
    ("kind" = 'plan' AND "planId" IS NOT NULL AND "credits" IS NULL)
    OR ("kind" = 'credits' AND "planId" IS NULL AND "credits" > 0)
    OR ("kind" = 'external' AND "planId" IS NULL AND "credits" IS NULL AND "skuId" IS NOT NULL
      AND "projectId" IS NOT NULL AND "externalProduct" IS NOT NULL
      AND "durationUnit" = 'month' AND "durationValue" > 0)
  ),
  CONSTRAINT "redeem_codes_plan_fk" FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id"),
  CONSTRAINT "redeem_codes_user_fk" FOREIGN KEY ("redeemedBy") REFERENCES "user"("id") ON DELETE SET NULL,
  CONSTRAINT "redeem_codes_order_fk" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL,
  CONSTRAINT "redeem_codes_subscription_fk" FOREIGN KEY ("subscriptionId") REFERENCES "subscriptions"("id") ON DELETE SET NULL,
  CONSTRAINT "redeem_codes_sku_fk" FOREIGN KEY ("skuId") REFERENCES "skus"("id"),
  CONSTRAINT "redeem_codes_project_fk" FOREIGN KEY ("projectId") REFERENCES "projects"("id")
);
CREATE INDEX "redeem_codes_order_idx" ON "redeem_codes" ("orderId");

CREATE TABLE "credit_grants" (
  "id" text PRIMARY KEY,
  "userId" text NOT NULL,
  "credits" integer NOT NULL,
  "remainingCredits" integer NOT NULL,
  "expiresAt" timestamp,
  "source" text NOT NULL DEFAULT 'redeem',
  "redeemCodeId" text,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "credit_grants_credits_valid" CHECK ("credits" > 0),
  CONSTRAINT "credit_grants_remaining_valid" CHECK ("remainingCredits" >= 0),
  CONSTRAINT "credit_grants_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE,
  CONSTRAINT "credit_grants_redeem_code_fk" FOREIGN KEY ("redeemCodeId") REFERENCES "redeem_codes"("id") ON DELETE SET NULL
);
CREATE INDEX "credit_grants_user_expiry_idx" ON "credit_grants" ("userId", "expiresAt");

CREATE TABLE "credit_transactions" (
  "id" text PRIMARY KEY,
  "userId" text NOT NULL,
  "creditGrantId" text NOT NULL,
  "delta" integer NOT NULL,
  "balanceAfter" integer NOT NULL,
  "reason" text NOT NULL,
  "referenceId" text,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "credit_transactions_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE,
  CONSTRAINT "credit_transactions_grant_fk" FOREIGN KEY ("creditGrantId") REFERENCES "credit_grants"("id") ON DELETE CASCADE
);
CREATE INDEX "credit_transactions_user_created_idx" ON "credit_transactions" ("userId", "createdAt");
CREATE INDEX "credit_transactions_grant_created_idx" ON "credit_transactions" ("creditGrantId", "createdAt");

CREATE TABLE "api_usage" (
  "id" text PRIMARY KEY,
  "userId" text NOT NULL,
  "planId" text NOT NULL,
  "usageDate" text NOT NULL,
  "requestCount" integer NOT NULL DEFAULT 0,
  "windowStartedAt" timestamp NOT NULL DEFAULT now(),
  "windowCount" integer NOT NULL DEFAULT 0,
  CONSTRAINT "api_usage_counts_valid" CHECK ("requestCount" >= 0 AND "windowCount" >= 0),
  CONSTRAINT "api_usage_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE,
  CONSTRAINT "api_usage_plan_fk" FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id")
);
CREATE INDEX "api_usage_user_plan_date_idx" ON "api_usage" ("userId", "planId", "usageDate");

-- API 目录、密钥与网关账目 -------------------------------------------------

CREATE TABLE "api_keys" (
  "id" text PRIMARY KEY,
  "userId" text NOT NULL,
  "name" text NOT NULL,
  "kind" text NOT NULL DEFAULT 'custom',
  "prefix" text NOT NULL,
  "keyHash" text NOT NULL,
  "secretEncrypted" text,
  "expiresAt" timestamp,
  "lastUsedAt" timestamp,
  "revokedAt" timestamp,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "api_keys_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "api_keys_hash_unique" ON "api_keys" ("keyHash");
CREATE UNIQUE INDEX "api_keys_user_default_unique" ON "api_keys" ("userId") WHERE "kind" = 'default' AND "revokedAt" IS NULL;
CREATE INDEX "api_keys_user_created_idx" ON "api_keys" ("userId", "createdAt");

CREATE TABLE "api_services" (
  "id" text PRIMARY KEY,
  "projectId" text,
  "code" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "introduce" text NOT NULL DEFAULT '',
  "transport" text NOT NULL DEFAULT 'http',
  "bindingName" text,
  "baseUrl" text NOT NULL,
  "authType" text NOT NULL DEFAULT 'none',
  "authConfigEncrypted" text,
  "requiredPermissionId" text,
  "enabled" boolean NOT NULL DEFAULT true,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "api_services_transport_check" CHECK ("transport" IN ('http', 'worker_binding')),
  CONSTRAINT "api_services_worker_binding_check" CHECK (
    ("transport" = 'http' AND "bindingName" IS NULL)
    OR ("transport" = 'worker_binding' AND "bindingName" ~ '^[A-Z_][A-Z0-9_]{0,63}$')
  ),
  CONSTRAINT "api_services_project_fk" FOREIGN KEY ("projectId") REFERENCES "projects"("id"),
  CONSTRAINT "api_services_permission_fk" FOREIGN KEY ("requiredPermissionId") REFERENCES "permissions"("id") ON DELETE SET NULL
);
CREATE INDEX "api_services_permission_idx" ON "api_services" ("requiredPermissionId");

CREATE TABLE "service_apis" (
  "id" text PRIMARY KEY,
  "serviceId" text NOT NULL,
  "code" text NOT NULL,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "path" text NOT NULL,
  "method" text NOT NULL,
  "methods" text[] NOT NULL DEFAULT ARRAY['GET']::text[],
  "accept" text NOT NULL DEFAULT '',
  "requestBodyExample" text NOT NULL DEFAULT '',
  "parameters" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "usageUnits" integer NOT NULL DEFAULT 1,
  "chargeOn" text NOT NULL DEFAULT '200',
  "timeoutMs" integer NOT NULL DEFAULT 30000,
  "enabled" boolean NOT NULL DEFAULT true,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "service_apis_service_code_unique" UNIQUE ("serviceId", "code"),
  CONSTRAINT "service_apis_methods_nonempty" CHECK (
    cardinality("methods") BETWEEN 1 AND 5
    AND "methods" <@ ARRAY['GET', 'POST', 'PUT', 'PATCH', 'DELETE']::text[]
  ),
  CONSTRAINT "service_apis_usage_units_valid" CHECK ("usageUnits" >= 0),
  CONSTRAINT "service_apis_charge_on_valid" CHECK ("chargeOn" IN ('200', '2xx')),
  CONSTRAINT "service_apis_timeout_valid" CHECK ("timeoutMs" BETWEEN 100 AND 120000),
  CONSTRAINT "service_apis_service_fk" FOREIGN KEY ("serviceId") REFERENCES "api_services"("id") ON DELETE CASCADE
);
CREATE INDEX "service_apis_service_idx" ON "service_apis" ("serviceId");

-- 用量报表账目，与 0021 一致：不设外键，删除用户、密钥或服务后仍保留记录。
CREATE TABLE "gateway_requests" (
  "id" text PRIMARY KEY,
  "userId" text NOT NULL,
  "apiKeyId" text,
  "serviceId" text NOT NULL,
  "apiId" text NOT NULL,
  "requestMethod" text NOT NULL,
  "outcome" text NOT NULL,
  "responseStatus" integer NOT NULL,
  "upstreamStatus" integer,
  "configuredUsageUnits" integer NOT NULL DEFAULT 0,
  "chargedUsageUnits" integer NOT NULL DEFAULT 0,
  "allowanceSource" text,
  "durationMs" integer NOT NULL DEFAULT 0,
  "errorCode" text,
  "createdAt" timestamp NOT NULL DEFAULT now()
);
CREATE INDEX "gateway_requests_created_idx" ON "gateway_requests" ("createdAt");
CREATE INDEX "gateway_requests_user_created_idx" ON "gateway_requests" ("userId", "createdAt");
CREATE INDEX "gateway_requests_service_created_idx" ON "gateway_requests" ("serviceId", "createdAt");
CREATE INDEX "gateway_requests_api_created_idx" ON "gateway_requests" ("apiId", "createdAt");
CREATE INDEX "gateway_requests_outcome_created_idx" ON "gateway_requests" ("outcome", "createdAt");

-- 异步履约 -----------------------------------------------------------------

CREATE TABLE "outbox_events" (
  "id" text PRIMARY KEY,
  "aggregateType" text NOT NULL,
  "aggregateId" text NOT NULL,
  "eventType" text NOT NULL,
  "destination" text NOT NULL DEFAULT 'commerce',
  "deduplicationKey" text NOT NULL,
  "payload" jsonb NOT NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "attemptCount" integer NOT NULL DEFAULT 0,
  "availableAt" timestamp NOT NULL DEFAULT now(),
  "claimedAt" timestamp,
  "claimedBy" text,
  "publishedAt" timestamp,
  "lastError" text,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "outbox_events_status_valid" CHECK ("status" IN ('pending', 'publishing', 'published', 'failed')),
  CONSTRAINT "outbox_events_attempt_count_valid" CHECK ("attemptCount" >= 0),
  CONSTRAINT "outbox_events_destination_dedupe_unique" UNIQUE ("destination", "deduplicationKey")
);
CREATE INDEX "outbox_events_dispatch_idx" ON "outbox_events" ("status", "availableAt", "createdAt");
CREATE INDEX "outbox_events_aggregate_idx" ON "outbox_events" ("aggregateType", "aggregateId", "createdAt");

CREATE TABLE "external_effect_attempts" (
  "id" text PRIMARY KEY,
  "providerEventId" text,
  "orderId" text,
  "effectType" text NOT NULL,
  "idempotencyKey" text NOT NULL,
  "target" text NOT NULL DEFAULT '',
  "status" text NOT NULL DEFAULT 'claimed',
  "attemptCount" integer NOT NULL DEFAULT 1,
  "requestPayload" jsonb,
  "responsePayload" jsonb,
  "claimedAt" timestamp NOT NULL DEFAULT now(),
  "completedAt" timestamp,
  "nextAttemptAt" timestamp,
  "lastError" text,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "external_effect_attempts_status_valid" CHECK ("status" IN ('claimed', 'succeeded', 'failed', 'unknown')),
  CONSTRAINT "external_effect_attempts_attempt_count_valid" CHECK ("attemptCount" > 0),
  CONSTRAINT "external_effect_attempts_idempotency_unique" UNIQUE ("effectType", "idempotencyKey"),
  CONSTRAINT "external_effect_attempts_provider_event_fk" FOREIGN KEY ("providerEventId") REFERENCES "provider_events"("id") ON DELETE SET NULL,
  CONSTRAINT "external_effect_attempts_order_fk" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL
);
CREATE INDEX "external_effect_attempts_retry_idx" ON "external_effect_attempts" ("status", "nextAttemptAt");
CREATE INDEX "external_effect_attempts_provider_event_idx" ON "external_effect_attempts" ("providerEventId");
CREATE INDEX "external_effect_attempts_order_idx" ON "external_effect_attempts" ("orderId");

CREATE TABLE "buyer_references" (
  "userId" text PRIMARY KEY,
  "reference" text NOT NULL UNIQUE,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "buyer_references_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE
);

CREATE TABLE "redeem_attempts" (
  "userId" text PRIMARY KEY,
  "windowStartedAt" timestamp NOT NULL,
  "misses" integer NOT NULL,
  CONSTRAINT "redeem_attempts_misses_valid" CHECK ("misses" >= 0),
  CONSTRAINT "redeem_attempts_user_fk" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE
);

CREATE TABLE "commerce_dead_letters" (
  "id" text PRIMARY KEY,
  "queueName" text NOT NULL,
  "messageId" text NOT NULL,
  "payload" jsonb NOT NULL,
  "replayable" boolean NOT NULL DEFAULT false,
  "status" text NOT NULL DEFAULT 'pending',
  "deliveryAttempts" integer NOT NULL DEFAULT 0,
  "failedAt" timestamp NOT NULL,
  "replayedAt" timestamp,
  "replayedBy" text,
  "lastError" text,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "commerce_dead_letters_status_valid" CHECK ("status" IN ('pending', 'replaying', 'replayed', 'dismissed')),
  CONSTRAINT "commerce_dead_letters_attempts_valid" CHECK ("deliveryAttempts" >= 0),
  CONSTRAINT "commerce_dead_letters_message_unique" UNIQUE ("queueName", "messageId"),
  CONSTRAINT "commerce_dead_letters_replayed_by_fk" FOREIGN KEY ("replayedBy") REFERENCES "user"("id") ON DELETE SET NULL
);
CREATE INDEX "commerce_dead_letters_status_idx" ON "commerce_dead_letters" ("status", "failedAt" DESC);

-- 必需的初始数据 -----------------------------------------------------------
-- 迁移只写入了支付服务商（0007），代码以固定 ID 'psp-afdian' 引用它。
-- 没有默认订阅计划的种子数据：管理员在后台创建的第一个计划会自动成为默认计划。

INSERT INTO "payment_providers" ("id", "code", "name") VALUES ('psp-afdian', 'afdian', '爱发电');
