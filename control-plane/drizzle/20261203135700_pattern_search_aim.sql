ALTER TYPE "public"."replay_search_objective" ADD VALUE 'pattern';--> statement-breakpoint
ALTER TYPE "public"."replay_search_stop_reason" ADD VALUE 'not-replay-provable' BEFORE 'requested';--> statement-breakpoint
ALTER TABLE "pattern" DROP CONSTRAINT "pattern_search_end_while_surfaced";--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "search_end_for_canary" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_search" ADD COLUMN "aim" jsonb;--> statement-breakpoint
ALTER TABLE "pattern" ADD CONSTRAINT "pattern_search_end_while_surfaced" CHECK (("pattern"."search_ended_at" is null) = ("pattern"."search_end_reason" is null) and ("pattern"."search_ended_at" is null or "pattern"."state" = 'surfaced') and (not "pattern"."search_end_for_canary" or "pattern"."search_ended_at" is not null));