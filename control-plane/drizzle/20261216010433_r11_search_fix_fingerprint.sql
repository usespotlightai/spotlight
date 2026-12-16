ALTER TABLE "pattern" ADD COLUMN "search_fix_fingerprint" text;--> statement-breakpoint
-- Fixes merged before this column read it from their pull request.
UPDATE "pattern"
SET "search_fix_fingerprint" = "config_pull_request"."proposing"
FROM "config_pull_request"
WHERE "pattern"."search_fix_pull_request" = "config_pull_request"."url"
  AND "config_pull_request"."state" = 'merged'
  AND "pattern"."search_fix_fingerprint" IS NULL;
