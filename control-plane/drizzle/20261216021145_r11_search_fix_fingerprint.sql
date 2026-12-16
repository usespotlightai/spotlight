ALTER TABLE "pattern" ADD COLUMN "search_fix_fingerprint" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "search_fix_based_on" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "search_fix_live_since" timestamp (3) with time zone;--> statement-breakpoint
-- Fixes merged before these columns read them from their pull request.
UPDATE "pattern"
SET "search_fix_fingerprint" = "config_pull_request"."proposing",
  "search_fix_based_on" = "config_pull_request"."based_on",
  "search_fix_live_since" = "config_pull_request"."applied_at"
FROM "config_pull_request"
WHERE "pattern"."search_fix_pull_request" = "config_pull_request"."url"
  AND "config_pull_request"."state" = 'merged';
