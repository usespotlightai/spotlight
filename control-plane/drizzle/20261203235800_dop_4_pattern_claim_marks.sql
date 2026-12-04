ALTER TABLE "replay" ADD COLUMN "pattern_claim" text;--> statement-breakpoint
ALTER TABLE "replay_entry" ADD COLUMN "claim_judgings" jsonb DEFAULT '[]'::jsonb NOT NULL;