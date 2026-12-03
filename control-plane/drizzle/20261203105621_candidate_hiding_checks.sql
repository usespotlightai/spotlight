ALTER TABLE "replay_candidate" ADD COLUMN "hiding" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_entry" ADD COLUMN "errors" integer;