-- Chooses, per API, which upstream answers use up allowance. Existing APIs, and
-- APIs inserted by the previous application version, keep charging for 200 only.

ALTER TABLE "service_apis"
  ADD COLUMN "chargeOn" text NOT NULL DEFAULT '200',
  ADD CONSTRAINT "service_apis_charge_on_valid" CHECK ("chargeOn" IN ('200', '2xx'));
