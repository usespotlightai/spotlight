ALTER TYPE "public"."usage_detector" ADD VALUE 'rediscovery';--> statement-breakpoint
ALTER TABLE "run_digest" ADD COLUMN "early_reads" jsonb;