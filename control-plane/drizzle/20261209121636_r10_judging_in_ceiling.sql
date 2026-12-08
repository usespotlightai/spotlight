ALTER TABLE "replay" ADD COLUMN "judging_amount" numeric(24, 12) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_search" ADD COLUMN "judging_amount" numeric(24, 12) DEFAULT 0 NOT NULL;