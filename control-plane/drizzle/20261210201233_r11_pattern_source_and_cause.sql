CREATE TYPE "public"."outside_cause" AS ENUM('base-moved', 'infrastructure-stop');--> statement-breakpoint
ALTER TABLE "github_pull_request" ADD COLUMN "clean_head" text;--> statement-breakpoint
ALTER TABLE "correction" ADD COLUMN "outside_cause" "outside_cause";--> statement-breakpoint
ALTER TABLE "pattern_member" ADD COLUMN "by_agent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "pattern_member" SET "by_agent" = true FROM "correction" WHERE "correction"."id" = "pattern_member"."correction_id" AND "correction"."source" = 'agent-review';
