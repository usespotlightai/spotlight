ALTER TABLE "pattern" DROP CONSTRAINT "pattern_fix_revert_while_surfaced";--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "fix_reverted_pull_request" text;--> statement-breakpoint
-- A fix reverted before this migration: its pull request is the one the GitHub context recorded as reverted by the same revert. When that revert reverted more than one, which was the fix is unclear, and the fix stays unknown.
UPDATE "pattern"
SET
  "fix_reverted_pull_request" = "reverted"."url",
  "version" = "pattern"."version" + 1
FROM (
  SELECT "workspace_id", "reverted_by", min("url") AS "url"
  FROM "github_pull_request"
  WHERE "reverted_by" IS NOT NULL
  GROUP BY "workspace_id", "reverted_by"
  HAVING count(*) = 1
) AS "reverted"
WHERE "pattern"."fix_reverted_by" IS NOT NULL
  AND "pattern"."fix_reverted_pull_request" IS NULL
  AND "reverted"."workspace_id" = "pattern"."workspace_id"
  AND "reverted"."reverted_by" = "pattern"."fix_reverted_by";--> statement-breakpoint
ALTER TABLE "pattern" ADD CONSTRAINT "pattern_fix_revert_while_surfaced" CHECK (("pattern"."fix_reverted_at" is null) = ("pattern"."fix_reverted_by" is null) and ("pattern"."fix_reverted_at" is not null or ("pattern"."fix_revert_reason" is null and "pattern"."fix_reverted_pull_request" is null)) and ("pattern"."fix_reverted_at" is null or "pattern"."state" = 'surfaced'));