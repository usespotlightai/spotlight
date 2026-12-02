ALTER TABLE "pattern" ADD COLUMN "check_commits" jsonb;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "fix_proofs" jsonb DEFAULT '[]'::jsonb NOT NULL;