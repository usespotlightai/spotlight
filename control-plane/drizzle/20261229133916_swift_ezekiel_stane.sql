ALTER TABLE "task_note" ADD COLUMN "raised_for" text;--> statement-breakpoint
ALTER TABLE "task_note" ADD COLUMN "asked_first" text;--> statement-breakpoint
ALTER TABLE "task_note" ADD COLUMN "asked_first_until" timestamp (3) with time zone;