-- Apply only to the verified database branch before deploying the 05B backend.
-- Additive and nullable; existing companies retain default dashboard behavior.
BEGIN;
ALTER TABLE "Business" ADD COLUMN IF NOT EXISTS "dashboardPreferences" JSONB;
COMMIT;
