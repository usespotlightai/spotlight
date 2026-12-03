CREATE TYPE "public"."lesson_component" AS ENUM('hook', 'script', 'skill', 'prompt', 'memory', 'tools', 'model', 'decisions');--> statement-breakpoint
CREATE TYPE "public"."lesson_confidence" AS ENUM('low', 'medium', 'high');--> statement-breakpoint
CREATE TYPE "public"."lesson_kind" AS ENUM('procedure', 'domain');--> statement-breakpoint
CREATE TYPE "public"."lesson_scope" AS ENUM('workspace', 'team', 'line', 'station');--> statement-breakpoint
CREATE TYPE "public"."lesson_verdict" AS ENUM('confounded', 'inconclusive', 'helped', 'no-effect', 'hurt');--> statement-breakpoint
CREATE TABLE "lesson" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"line_id" text NOT NULL,
	"station_id" text,
	"scope" "lesson_scope" NOT NULL,
	"kind" "lesson_kind" NOT NULL,
	"failure_mode" text NOT NULL,
	"component" "lesson_component",
	"cue" text NOT NULL,
	"lesson" text NOT NULL,
	"pattern_id" text,
	"candidate_id" text,
	"change" jsonb,
	"evidence" jsonb NOT NULL,
	"verdict" "lesson_verdict" NOT NULL,
	"confidence" "lesson_confidence" NOT NULL,
	"superseded_by" text,
	"created_at" timestamp (3) with time zone NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "lesson_pattern_change_key" UNIQUE NULLS NOT DISTINCT("pattern_id","candidate_id"),
	CONSTRAINT "lesson_station_of_station_scope" CHECK (("lesson"."scope" = 'station') = ("lesson"."station_id" is not null)),
	CONSTRAINT "lesson_change_of_candidate" CHECK (("lesson"."change" is null) = ("lesson"."candidate_id" is null))
);
--> statement-breakpoint
CREATE INDEX "lesson_team_idx" ON "lesson" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "lesson_workspace_idx" ON "lesson" USING btree ("workspace_id");