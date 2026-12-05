ALTER TABLE "judge_proposal" ADD COLUMN "tightened" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "judge_proposal" ADD COLUMN "agreement" jsonb;