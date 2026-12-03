CREATE TYPE "public"."canary_ending" AS ENUM('no-worse', 'worse', 'costlier', 'window-ended', 'stopped-by-person', 'pull-request-merged', 'pull-request-closed', 'live-changed', 'canary-off');--> statement-breakpoint
CREATE TYPE "public"."canary_pass" AS ENUM('suggest', 'merge');--> statement-breakpoint
CREATE TYPE "public"."canary_state" AS ENUM('running', 'passed', 'failed', 'inconclusive', 'stopped');--> statement-breakpoint
ALTER TYPE "public"."config_pull_request_close_reason" ADD VALUE 'canary-failed';--> statement-breakpoint
CREATE TABLE "canary" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"line_id" text NOT NULL,
	"station_id" text NOT NULL,
	"pull_request_id" text NOT NULL,
	"search_id" text NOT NULL,
	"candidate_id" text NOT NULL,
	"based_on" text NOT NULL,
	"proposing" text NOT NULL,
	"commit" text,
	"share" double precision NOT NULL,
	"margin" double precision NOT NULL,
	"alpha" double precision NOT NULL,
	"ends_at" timestamp (3) with time zone NOT NULL,
	"on_pass" "canary_pass" NOT NULL,
	"ceiling" double precision NOT NULL,
	"currency" text NOT NULL,
	"approval" jsonb NOT NULL,
	"started_at" timestamp (3) with time zone NOT NULL,
	"state" "canary_state" NOT NULL,
	"ended_at" timestamp (3) with time zone,
	"ending" "canary_ending",
	"ended_by" text,
	"reading" jsonb,
	"read_at" timestamp (3) with time zone,
	"version" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "canary_running_station_idx" ON "canary" USING btree ("station_id") WHERE "canary"."state" = 'running';--> statement-breakpoint
CREATE INDEX "canary_pull_request_idx" ON "canary" USING btree ("pull_request_id");--> statement-breakpoint
CREATE INDEX "canary_team_started_idx" ON "canary" USING btree ("team_id","started_at");