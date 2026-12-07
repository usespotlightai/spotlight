CREATE TYPE "public"."reference_question" AS ENUM('change', 'handover');--> statement-breakpoint
ALTER TABLE "replay_set_entry" ADD COLUMN "reference_question" "reference_question";