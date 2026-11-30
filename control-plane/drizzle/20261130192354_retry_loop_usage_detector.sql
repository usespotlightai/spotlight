ALTER TYPE "public"."usage_detector" ADD VALUE 'retry-loop' BEFORE 'slow-setup';--> statement-breakpoint
ALTER TABLE "run_digest" ADD COLUMN "loops" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "run_digest" ADD COLUMN "dropped_loop_kinds" integer DEFAULT 0 NOT NULL;