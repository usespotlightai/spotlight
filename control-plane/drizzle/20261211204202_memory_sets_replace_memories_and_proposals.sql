CREATE TYPE "public"."memory_retirement_state" AS ENUM('proposed', 'opened', 'merged', 'closed');--> statement-breakpoint
CREATE TABLE "memory_retirement" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"set_id" text NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"revision_id" text NOT NULL,
	"reason" text NOT NULL,
	"proposed_at" timestamp (3) with time zone NOT NULL,
	"state" "memory_retirement_state" DEFAULT 'proposed' NOT NULL,
	"repository" text NOT NULL,
	"path" text NOT NULL,
	"pull_request_number" integer,
	"pull_request_url" text,
	"settled_at" timestamp (3) with time zone,
	"job_attempts" integer DEFAULT 0 NOT NULL,
	"job_due_at" timestamp (3) with time zone,
	"waiting_since" timestamp (3) with time zone,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "memory_retirement_opened_has_pull_request" CHECK ("memory_retirement"."state" <> 'opened' or "memory_retirement"."pull_request_url" is not null),
	CONSTRAINT "memory_retirement_pull_request_whole" CHECK (("memory_retirement"."pull_request_number" is null) = ("memory_retirement"."pull_request_url" is null)),
	CONSTRAINT "memory_retirement_settled_matches_state" CHECK (("memory_retirement"."state" in ('merged', 'closed')) = ("memory_retirement"."settled_at" is not null)),
	CONSTRAINT "memory_retirement_attempts_not_negative" CHECK ("memory_retirement"."job_attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "memory_revision" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"set_id" text NOT NULL,
	"line_key" text,
	"station_key" text,
	"line_id" text,
	"station_id" text,
	"name" text NOT NULL,
	"digest" text NOT NULL,
	"content" text NOT NULL,
	"body" text NOT NULL,
	"repository" text,
	"paths" jsonb NOT NULL,
	"stood_from" timestamp (3) with time zone NOT NULL,
	"stood_until" timestamp (3) with time zone,
	CONSTRAINT "memory_revision_stood_in_order" CHECK ("memory_revision"."stood_until" is null or "memory_revision"."stood_until" >= "memory_revision"."stood_from")
);
--> statement-breakpoint
CREATE TABLE "memory_set" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"line_key" text,
	"station_key" text,
	"line_id" text,
	"station_id" text,
	"source_repository" text,
	"source_path" text,
	"writable" boolean NOT NULL,
	"applied_at" timestamp (3) with time zone NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "memory_set_place_idx" UNIQUE NULLS NOT DISTINCT("team_id","line_key","station_key"),
	CONSTRAINT "memory_set_station_on_line" CHECK (("memory_set"."station_key" is null or "memory_set"."line_key" is not null) and ("memory_set"."line_key" is null) = ("memory_set"."line_id" is null) and ("memory_set"."station_key" is null) = ("memory_set"."station_id" is null)),
	CONSTRAINT "memory_set_source_whole" CHECK (("memory_set"."source_repository" is null) = ("memory_set"."source_path" is null) and (not "memory_set"."writable" or "memory_set"."source_repository" is not null))
);
--> statement-breakpoint
DROP TABLE "duplicate_check" CASCADE;--> statement-breakpoint
DROP TABLE "memory" CASCADE;--> statement-breakpoint
DROP TABLE "memory_proposal" CASCADE;--> statement-breakpoint
DROP TABLE "memory_proposal_set" CASCADE;--> statement-breakpoint
DROP TABLE "memory_upkeep" CASCADE;--> statement-breakpoint
DROP TABLE "memory_upkeep_proposal" CASCADE;--> statement-breakpoint
DROP TABLE "memory_upkeep_schedule" CASCADE;--> statement-breakpoint
DROP TABLE "memory_use" CASCADE;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "route_revision_id" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "route_retirement_id" text;--> statement-breakpoint
CREATE INDEX "memory_retirement_revision_idx" ON "memory_retirement" USING btree ("team_id","revision_id","proposed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "memory_retirement_waiting_idx" ON "memory_retirement" USING btree ("revision_id") WHERE "memory_retirement"."state" in ('proposed', 'opened');--> statement-breakpoint
CREATE INDEX "memory_retirement_due_idx" ON "memory_retirement" USING btree ("job_due_at") WHERE "memory_retirement"."state" = 'proposed';--> statement-breakpoint
CREATE INDEX "memory_retirement_pull_request_idx" ON "memory_retirement" USING btree ("pull_request_url");--> statement-breakpoint
CREATE UNIQUE INDEX "memory_revision_standing_idx" ON "memory_revision" USING btree ("set_id","name") WHERE "memory_revision"."stood_until" is null;--> statement-breakpoint
CREATE INDEX "memory_revision_team_idx" ON "memory_revision" USING btree ("team_id","stood_from","stood_until");--> statement-breakpoint
CREATE INDEX "memory_revision_set_idx" ON "memory_revision" USING btree ("set_id","name");--> statement-breakpoint
CREATE INDEX "memory_revision_body_search_idx" ON "memory_revision" USING gin (to_tsvector('english', "body"));--> statement-breakpoint
ALTER TABLE "pattern" DROP COLUMN "route_upkeep_id";--> statement-breakpoint
DROP TYPE "public"."duplicate_check_state";--> statement-breakpoint
DROP TYPE "public"."memory_kind";--> statement-breakpoint
DROP TYPE "public"."memory_proposal_state";--> statement-breakpoint
DROP TYPE "public"."memory_source";--> statement-breakpoint
DROP TYPE "public"."memory_status";--> statement-breakpoint
DROP TYPE "public"."memory_upkeep_change";--> statement-breakpoint
DROP TYPE "public"."memory_upkeep_finding";--> statement-breakpoint
DROP TYPE "public"."memory_upkeep_proposal_state";