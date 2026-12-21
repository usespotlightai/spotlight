-- R11-P2-54: a queued run says when no online host can start its image.
ALTER TYPE "public"."run_wait_reason" ADD VALUE 'image-unavailable' BEFORE 'no-pool-has-room';--> statement-breakpoint
ALTER TABLE "run_wait" ADD COLUMN "image" text;