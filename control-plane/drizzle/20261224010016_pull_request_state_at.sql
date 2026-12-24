ALTER TABLE "github_pull_request" ADD COLUMN "state_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "task_pull_request" ADD COLUMN "state_at" timestamp (3) with time zone;