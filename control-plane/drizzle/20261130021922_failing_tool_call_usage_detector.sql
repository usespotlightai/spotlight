CREATE TYPE "public"."run_digest_state" AS ENUM('digested', 'unreadable', 'undigestible');--> statement-breakpoint
ALTER TYPE "public"."usage_detector" ADD VALUE 'failing-tool-call' BEFORE 'ineffective-memory';--> statement-breakpoint
CREATE TABLE "run_digest" (
	"run_id" text NOT NULL,
	"attempt" integer NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"task_id" text NOT NULL,
	"recorded_at" timestamp (3) with time zone NOT NULL,
	"state" "run_digest_state" NOT NULL,
	"shape" integer NOT NULL,
	"failures" jsonb NOT NULL,
	"digested_at" timestamp (3) with time zone NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "run_digest_run_id_attempt_pk" PRIMARY KEY("run_id","attempt")
);
--> statement-breakpoint
CREATE INDEX "run_digest_recorded_idx" ON "run_digest" USING btree ("recorded_at");--> statement-breakpoint
CREATE INDEX "run_digest_task_idx" ON "run_digest" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "run_digest_team_idx" ON "run_digest" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "run_digest_workspace_idx" ON "run_digest" USING btree ("workspace_id");