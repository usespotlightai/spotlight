ALTER TYPE "public"."usage_detector" ADD VALUE 'slow-setup';--> statement-breakpoint
ALTER TABLE "run_digest" ADD COLUMN "setup" jsonb;