ALTER TYPE "public"."replay_stop_cause" ADD VALUE 'mispriced';--> statement-breakpoint
ALTER TABLE "replay" ADD COLUMN "planned_rate" double precision;