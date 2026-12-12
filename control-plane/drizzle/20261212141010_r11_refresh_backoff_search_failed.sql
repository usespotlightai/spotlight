ALTER TABLE "pattern" ADD COLUMN "search_failed_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "replay_set" ADD COLUMN "failed_refreshes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_set" ADD COLUMN "refresh_retry_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "pattern" ADD CONSTRAINT "pattern_search_failed_while_surfaced" CHECK ("pattern"."search_failed_at" is null or "pattern"."state" = 'surfaced');--> statement-breakpoint
ALTER TABLE "replay_set" ADD CONSTRAINT "replay_set_failed_refreshes_whole" CHECK (("replay_set"."failed_refreshes" = 0) = ("replay_set"."refresh_retry_at" is null) and "replay_set"."failed_refreshes" >= 0);