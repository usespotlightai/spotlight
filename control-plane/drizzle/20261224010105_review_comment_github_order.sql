ALTER TABLE "review_comment" ADD COLUMN "changed_on_github_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "review_comment" ADD COLUMN "answers_on_github" bigint;