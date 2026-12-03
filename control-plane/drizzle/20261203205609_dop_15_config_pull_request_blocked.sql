ALTER TYPE "public"."config_pull_request_error" ADD VALUE 'live-changed' BEFORE 'edit-failed';--> statement-breakpoint
ALTER TYPE "public"."config_pull_request_state" ADD VALUE 'blocked' BEFORE 'opened';--> statement-breakpoint
ALTER TYPE "public"."search_skip_reason" ADD VALUE 'source-drifted';--> statement-breakpoint
DROP INDEX "config_pull_request_due_idx";--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "search_block" jsonb;--> statement-breakpoint
ALTER TABLE "config_pull_request" ADD COLUMN "blocked_since" timestamp (3) with time zone;--> statement-breakpoint
CREATE INDEX "config_pull_request_due_idx" ON "config_pull_request" USING btree ("state","due_at") WHERE "config_pull_request"."due_at" is not null;