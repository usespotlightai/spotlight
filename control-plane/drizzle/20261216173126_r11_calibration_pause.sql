ALTER TYPE "public"."replay_state" ADD VALUE 'paused';--> statement-breakpoint
ALTER TABLE "replay" ADD COLUMN "paused_at" timestamp (3) with time zone;