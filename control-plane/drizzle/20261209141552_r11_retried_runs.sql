ALTER TABLE "replay_entry" ADD COLUMN "retried_runs" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_entry" ADD COLUMN "due_at" timestamp (3) with time zone;