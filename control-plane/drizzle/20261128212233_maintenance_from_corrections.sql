CREATE TYPE "public"."correction_verdict" AS ENUM('none', 'pattern');--> statement-breakpoint
CREATE TYPE "public"."correction_source" AS ENUM('message', 'sent-back', 'held', 'review-comment', 'push', 'revert');--> statement-breakpoint
CREATE TYPE "public"."pattern_route" AS ENUM('task', 'search', 'memory');--> statement-breakpoint
CREATE TYPE "public"."pattern_state" AS ENUM('watching', 'surfaced', 'filed', 'fixing', 'resolved', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."pattern_type" AS ENUM('codebase', 'station', 'process');--> statement-breakpoint
ALTER TYPE "public"."notice_form" ADD VALUE 'pattern';--> statement-breakpoint
CREATE TABLE "correction" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"line_id" text NOT NULL,
	"station_id" text NOT NULL,
	"task_id" text NOT NULL,
	"run_id" text NOT NULL,
	"source" "correction_source" NOT NULL,
	"key" text NOT NULL,
	"text" text,
	"repository" text,
	"path" text,
	"line_start" integer,
	"line_end" integer,
	"pair_repository" text,
	"before" text,
	"after" text,
	"note_position" integer,
	"author_id" text,
	"at" timestamp (3) with time zone NOT NULL,
	"verdict" "correction_verdict",
	"pattern_key" text,
	"pattern_summary" text,
	"pattern_type" "pattern_type",
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "correction_pair_whole" CHECK (("correction"."before" is null) = ("correction"."after" is null) and ("correction"."before" is null) = ("correction"."pair_repository" is null)),
	CONSTRAINT "correction_pattern_classified" CHECK (("correction"."verdict" = 'pattern') = ("correction"."pattern_key" is not null))
);
--> statement-breakpoint
CREATE TABLE "correction_pattern" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"line_id" text NOT NULL,
	"key" text NOT NULL,
	"summary" text NOT NULL,
	"type" "pattern_type" NOT NULL,
	"state" "pattern_state" NOT NULL,
	"route_kind" "pattern_route",
	"route_task_id" text,
	"route_memory_id" text,
	"surfaced_at" timestamp (3) with time zone,
	"fixing_since" timestamp (3) with time zone,
	"search_claimed_at" timestamp (3) with time zone,
	"dismissed_by" text,
	"dismissed_at" timestamp (3) with time zone,
	"dismissed_until" timestamp (3) with time zone,
	"check_command" text,
	"checked_at" timestamp (3) with time zone,
	"check_results" jsonb,
	"filed_count" integer DEFAULT 0 NOT NULL,
	"merged_count" integer DEFAULT 0 NOT NULL,
	"closed_count" integer DEFAULT 0 NOT NULL,
	"dismissed_count" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "correction_pattern_dismissal_whole" CHECK (("correction_pattern"."state" = 'dismissed') = ("correction_pattern"."dismissed_until" is not null)),
	CONSTRAINT "correction_pattern_search_claim_while_surfaced" CHECK ("correction_pattern"."search_claimed_at" is null or "correction_pattern"."state" = 'surfaced')
);
--> statement-breakpoint
CREATE TABLE "grouping_spend" (
	"team_id" text NOT NULL,
	"month" text NOT NULL,
	"workspace_id" text NOT NULL,
	"spent_usd" numeric(24, 12) NOT NULL,
	"sessions" integer DEFAULT 0 NOT NULL,
	"unpriced" integer DEFAULT 0 NOT NULL,
	"estimated" integer DEFAULT 0 NOT NULL,
	"reserved" text[] DEFAULT '{}'::text[] NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "grouping_spend_team_id_month_pk" PRIMARY KEY("team_id","month")
);
--> statement-breakpoint
CREATE TABLE "pattern_member" (
	"pattern_id" text NOT NULL,
	"correction_id" text NOT NULL,
	"task_id" text NOT NULL,
	"station_id" text NOT NULL,
	"at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "pattern_member_pattern_id_correction_id_pk" PRIMARY KEY("pattern_id","correction_id")
);
--> statement-breakpoint
CREATE TABLE "task_grouping" (
	"task_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"line_id" text NOT NULL,
	"round" integer NOT NULL,
	"pending" boolean NOT NULL,
	"job_attempts" integer DEFAULT 0 NOT NULL,
	"job_due_at" timestamp (3) with time zone,
	"waiting_since" timestamp (3) with time zone,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "task_grouping_counts_not_negative" CHECK ("task_grouping"."round" >= 1 and "task_grouping"."job_attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "line" ADD COLUMN "maintenance" jsonb;--> statement-breakpoint
ALTER TABLE "pattern_member" ADD CONSTRAINT "pattern_member_pattern_id_correction_pattern_id_fk" FOREIGN KEY ("pattern_id") REFERENCES "public"."correction_pattern"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "correction_task_key_idx" ON "correction" USING btree ("task_id","key");--> statement-breakpoint
CREATE INDEX "correction_station_at_idx" ON "correction" USING btree ("station_id","at");--> statement-breakpoint
CREATE INDEX "correction_team_idx" ON "correction" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "correction_line_idx" ON "correction" USING btree ("line_id");--> statement-breakpoint
CREATE INDEX "correction_workspace_idx" ON "correction" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "correction_pattern_line_key_idx" ON "correction_pattern" USING btree ("line_id","key");--> statement-breakpoint
CREATE INDEX "correction_pattern_route_task_idx" ON "correction_pattern" USING btree ("route_task_id");--> statement-breakpoint
CREATE INDEX "correction_pattern_team_idx" ON "correction_pattern" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "correction_pattern_workspace_idx" ON "correction_pattern" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "grouping_spend_workspace_idx" ON "grouping_spend" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "pattern_member_correction_idx" ON "pattern_member" USING btree ("correction_id");--> statement-breakpoint
CREATE INDEX "pattern_member_task_idx" ON "pattern_member" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "task_grouping_due_idx" ON "task_grouping" USING btree ("pending","job_due_at");--> statement-breakpoint
CREATE INDEX "task_grouping_team_idx" ON "task_grouping" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "task_grouping_line_idx" ON "task_grouping" USING btree ("line_id");