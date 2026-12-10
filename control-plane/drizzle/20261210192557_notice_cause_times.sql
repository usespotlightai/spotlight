ALTER TABLE "notice" ADD COLUMN "cause_since" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "notice" ADD COLUMN "cause_ended_at" timestamp (3) with time zone;