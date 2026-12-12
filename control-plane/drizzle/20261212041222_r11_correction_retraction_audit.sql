ALTER TABLE "correction" ADD COLUMN "retracted_by" text;--> statement-breakpoint
ALTER TABLE "correction" ADD COLUMN "retracted_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "correction" ADD COLUMN "restored_by" text;--> statement-breakpoint
ALTER TABLE "correction" ADD COLUMN "restored_at" timestamp (3) with time zone;