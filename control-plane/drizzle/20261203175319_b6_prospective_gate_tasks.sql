ALTER TYPE "public"."replay_search_state" ADD VALUE 'waiting' BEFORE 'finished';--> statement-breakpoint
ALTER TABLE "replay_search" ADD COLUMN "gate" jsonb;