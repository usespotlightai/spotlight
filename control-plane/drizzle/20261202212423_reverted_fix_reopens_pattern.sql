ALTER TABLE "github_pull_request" ADD COLUMN "revert_reason" text;--> statement-breakpoint
ALTER TABLE "github_pull_request" ADD COLUMN "reverted_because" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "fix_reverted_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "fix_reverted_by" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "fix_revert_reason" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD CONSTRAINT "pattern_fix_revert_while_surfaced" CHECK (("pattern"."fix_reverted_at" is null) = ("pattern"."fix_reverted_by" is null) and ("pattern"."fix_reverted_at" is not null or "pattern"."fix_revert_reason" is null) and ("pattern"."fix_reverted_at" is null or "pattern"."state" = 'surfaced'));