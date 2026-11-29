CREATE TYPE "public"."config_change_outcome_closing" AS ENUM('closed', 'superseded');--> statement-breakpoint
CREATE TABLE "config_change_outcome" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"line_id" text NOT NULL,
	"station_id" text NOT NULL,
	"fingerprint_before" text NOT NULL,
	"fingerprint_after" text NOT NULL,
	"first_run_id" text NOT NULL,
	"took_effect_at" timestamp (3) with time zone NOT NULL,
	"pull_request" text,
	"commit_repository" text,
	"commit_sha" text,
	"lookups" integer DEFAULT 0 NOT NULL,
	"pending" boolean NOT NULL,
	"job_attempts" integer DEFAULT 0 NOT NULL,
	"job_due_at" timestamp (3) with time zone,
	"waiting_since" timestamp (3) with time zone,
	"collected" integer NOT NULL,
	"closed_at" timestamp (3) with time zone,
	"closed_as" "config_change_outcome_closing",
	"remeasure_at" timestamp (3) with time zone,
	"measures" jsonb,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "config_change_outcome_closing_whole" CHECK (("config_change_outcome"."closed_at" is null) = ("config_change_outcome"."measures" is null) and ("config_change_outcome"."closed_at" is null) = ("config_change_outcome"."closed_as" is null)),
	CONSTRAINT "config_change_outcome_remeasured_while_collecting" CHECK ("config_change_outcome"."closed_at" is null or "config_change_outcome"."remeasure_at" is null),
	CONSTRAINT "config_change_outcome_commit_whole" CHECK (("config_change_outcome"."commit_repository" is null) = ("config_change_outcome"."commit_sha" is null)),
	CONSTRAINT "config_change_outcome_collected_not_negative" CHECK ("config_change_outcome"."collected" >= 0)
);
--> statement-breakpoint
CREATE TABLE "config_change_outcome_comment" (
	"workspace_id" text NOT NULL,
	"pull_request" text NOT NULL,
	"requests" integer NOT NULL,
	"job_attempts" integer DEFAULT 0 NOT NULL,
	"job_due_at" timestamp (3) with time zone,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "config_change_outcome_comment_workspace_id_pull_request_pk" PRIMARY KEY("workspace_id","pull_request"),
	CONSTRAINT "config_change_outcome_comment_requested" CHECK ("config_change_outcome_comment"."requests" >= 1)
);
--> statement-breakpoint
CREATE TABLE "applied_commit" (
	"line_id" text NOT NULL,
	"line_version" integer NOT NULL,
	"station_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"repository" text NOT NULL,
	"sha" text NOT NULL,
	"applied_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "applied_commit_line_id_line_version_station_id_pk" PRIMARY KEY("line_id","line_version","station_id")
);
--> statement-breakpoint
ALTER TABLE "run_fact" ADD COLUMN "agent_fingerprint" text;--> statement-breakpoint
ALTER TABLE "run_record" ADD COLUMN "agent_fingerprint" text;--> statement-breakpoint
CREATE UNIQUE INDEX "config_change_outcome_first_run_idx" ON "config_change_outcome" USING btree ("station_id","first_run_id");--> statement-breakpoint
CREATE INDEX "config_change_outcome_station_idx" ON "config_change_outcome" USING btree ("station_id","took_effect_at","first_run_id" collate "C");--> statement-breakpoint
CREATE INDEX "config_change_outcome_due_idx" ON "config_change_outcome" USING btree ("job_due_at") WHERE "config_change_outcome"."pending";--> statement-breakpoint
CREATE INDEX "config_change_outcome_remeasure_idx" ON "config_change_outcome" USING btree ("remeasure_at") WHERE "config_change_outcome"."remeasure_at" is not null;--> statement-breakpoint
CREATE INDEX "config_change_outcome_pull_request_idx" ON "config_change_outcome" USING btree ("workspace_id","pull_request");--> statement-breakpoint
CREATE INDEX "config_change_outcome_team_idx" ON "config_change_outcome" USING btree ("workspace_id","team_id","took_effect_at");--> statement-breakpoint
CREATE INDEX "config_change_outcome_comment_due_idx" ON "config_change_outcome_comment" USING btree ("job_due_at");--> statement-breakpoint
CREATE INDEX "applied_commit_station_idx" ON "applied_commit" USING btree ("station_id","applied_at");