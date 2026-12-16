ALTER TABLE "pattern" ADD COLUMN "search_fix_fingerprint" text;--> statement-breakpoint
-- R11-P1-73: a pattern fixed by its search's merged config change keeps the config fingerprint that change proposed, so its settling counts only runs on that config. One merged before this reads it from its pull request.
UPDATE "pattern"
SET "search_fix_fingerprint" = "config_pull_request"."proposing"
FROM "config_pull_request"
WHERE "pattern"."search_fix_pull_request" = "config_pull_request"."url"
  AND "config_pull_request"."state" = 'merged'
  AND "pattern"."search_fix_fingerprint" IS NULL;
