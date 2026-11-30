ALTER TYPE "public"."usage_detector" ADD VALUE 'wasted-order';--> statement-breakpoint
ALTER TABLE "run_digest" ADD COLUMN "wasted_lookups" jsonb;