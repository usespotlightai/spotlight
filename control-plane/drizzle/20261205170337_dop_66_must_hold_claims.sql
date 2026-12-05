ALTER TABLE "change_judging" ADD COLUMN "must_hold" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "judge_proposal" ADD COLUMN "must_hold" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "judge_proposal" ADD COLUMN "hardened" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_candidate" ADD COLUMN "must_hold" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "side_by_side_judging" ADD COLUMN "must_hold" jsonb DEFAULT '[]'::jsonb NOT NULL;