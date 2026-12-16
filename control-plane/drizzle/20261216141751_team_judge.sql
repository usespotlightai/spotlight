ALTER TYPE "public"."replay_judging_failure" ADD VALUE 'judge-changed';--> statement-breakpoint
ALTER TYPE "public"."replay_search_stop_reason" ADD VALUE 'judge-changed';--> statement-breakpoint
ALTER TYPE "public"."replay_stop_cause" ADD VALUE 'judge-changed';--> statement-breakpoint
CREATE TABLE "team_judge" (
	"id" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"harness" text NOT NULL,
	"profile" text NOT NULL,
	"model" text NOT NULL,
	"effort" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_judge_team_id_unique" UNIQUE("team_id")
);
--> statement-breakpoint
CREATE TABLE "judge_refusal" (
	"team_id" text PRIMARY KEY NOT NULL,
	"stamp" text NOT NULL,
	"refused_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assist_session" DROP CONSTRAINT "assist_session_failure";--> statement-breakpoint
ALTER TABLE "change_judging" ADD COLUMN "judged_by" text;--> statement-breakpoint
ALTER TABLE "replay" ADD COLUMN "judged_by" text;--> statement-breakpoint
ALTER TABLE "side_by_side_judging" ADD COLUMN "judged_by" text;--> statement-breakpoint
ALTER TABLE "assist_session" ADD CONSTRAINT "assist_session_failure" CHECK (("assist_session"."status" = 'failed') = ("assist_session"."failure" is not null) and ("assist_session"."failure" is null or "assist_session"."failure" in ('no-harness', 'base-run-elsewhere', 'run-refused', 'run-failed', 'no-result')));