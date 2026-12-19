CREATE TYPE "public"."judge_proposal_origin" AS ENUM('proof', 'draft');--> statement-breakpoint
ALTER TABLE "judge_proposal" ADD COLUMN "origin" "judge_proposal_origin" DEFAULT 'proof' NOT NULL;--> statement-breakpoint
ALTER TABLE "judge_proposal" ADD COLUMN "loosened" jsonb DEFAULT '[]'::jsonb NOT NULL;