ALTER TYPE "public"."canary_ending" RENAME VALUE 'no-effect' TO 'pattern-unclear';--> statement-breakpoint
DROP INDEX "canary_running_station_idx";--> statement-breakpoint
ALTER TABLE "canary" ALTER COLUMN "state" SET DATA TYPE text;--> statement-breakpoint
UPDATE "canary" SET "state" = 'inconclusive' WHERE "state" = 'no-effect';--> statement-breakpoint
DROP TYPE "public"."canary_state";--> statement-breakpoint
CREATE TYPE "public"."canary_state" AS ENUM('running', 'passed', 'failed', 'inconclusive', 'stopped');--> statement-breakpoint
ALTER TABLE "canary" ALTER COLUMN "state" SET DATA TYPE "public"."canary_state" USING "state"::"public"."canary_state";--> statement-breakpoint
CREATE UNIQUE INDEX "canary_running_station_idx" ON "canary" USING btree ("station_id") WHERE "canary"."state" = 'running';--> statement-breakpoint
ALTER TABLE "config_pull_request" ALTER COLUMN "closed_because" SET DATA TYPE text;--> statement-breakpoint
UPDATE "config_pull_request" SET "closed_because" = 'stale' WHERE "closed_because" = 'canary-no-effect';--> statement-breakpoint
DROP TYPE "public"."config_pull_request_close_reason";--> statement-breakpoint
CREATE TYPE "public"."config_pull_request_close_reason" AS ENUM('stale', 'by-person', 'canary-failed');--> statement-breakpoint
ALTER TABLE "config_pull_request" ALTER COLUMN "closed_because" SET DATA TYPE "public"."config_pull_request_close_reason" USING "closed_because"::"public"."config_pull_request_close_reason";;--> statement-breakpoint
UPDATE "pattern" SET "canary_verdict" = jsonb_set("canary_verdict", '{kind}', '"inconclusive"') WHERE "canary_verdict"->>'kind' = 'no-effect';
