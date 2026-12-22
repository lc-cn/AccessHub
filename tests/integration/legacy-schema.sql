-- Test fixture only: the tables that already existed before drizzle/0001.
-- The original DDL was never committed. This is reconstructed from the first
-- committed lib/db/schema.ts with the changes made by 0001..0023 undone, so
-- objects created by hand in an existing deployment may be missing here.

CREATE TABLE "user" (
  "id" text PRIMARY KEY,
  "name" text NOT NULL,
  "email" text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL DEFAULT false,
  "image" text,
  "role" text NOT NULL DEFAULT 'user',
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now()
);

CREATE TABLE "session" (
  "id" text PRIMARY KEY,
  "expiresAt" timestamp NOT NULL,
  "token" text NOT NULL UNIQUE,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  "ipAddress" text,
  "userAgent" text,
  "userId" text NOT NULL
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
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now()
);

CREATE TABLE "verification" (
  "id" text PRIMARY KEY,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expiresAt" timestamp NOT NULL,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now()
);

CREATE TABLE "groups" (
  "id" text PRIMARY KEY,
  "name" text NOT NULL UNIQUE,
  "description" text NOT NULL DEFAULT '',
  "isDefault" boolean NOT NULL DEFAULT false,
  "rateLimit" integer NOT NULL DEFAULT 60,
  "dailyLimit" integer,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now()
);

CREATE TABLE "group_memberships" (
  "id" text PRIMARY KEY,
  "userId" text NOT NULL,
  "groupId" text NOT NULL,
  "startsAt" timestamp NOT NULL DEFAULT now(),
  "expiresAt" timestamp,
  "source" text NOT NULL DEFAULT 'default',
  "createdAt" timestamp NOT NULL DEFAULT now()
);

CREATE TABLE "redeem_codes" (
  "id" text PRIMARY KEY,
  "code" text NOT NULL UNIQUE,
  "groupId" text NOT NULL,
  "durationDays" integer NOT NULL,
  "expiresAt" timestamp,
  "redeemedAt" timestamp,
  "redeemedBy" text,
  "createdAt" timestamp NOT NULL DEFAULT now()
);

CREATE TABLE "api_usage" (
  "id" text PRIMARY KEY,
  "userId" text NOT NULL,
  "usageDate" text NOT NULL,
  "requestCount" integer NOT NULL DEFAULT 0,
  "windowStartedAt" timestamp NOT NULL DEFAULT now(),
  "windowCount" integer NOT NULL DEFAULT 0
);

CREATE TABLE "app_settings" (
  "key" text PRIMARY KEY,
  "value" text NOT NULL,
  "updatedAt" timestamp NOT NULL DEFAULT now()
);
