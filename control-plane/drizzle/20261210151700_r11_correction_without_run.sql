CREATE TYPE "public"."correction_without_run_reason" AS ENUM('unknown-commit', 'no-run-before');--> statement-breakpoint
CREATE TABLE "correction_without_run" (
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"line_id" text NOT NULL,
	"task_id" text NOT NULL,
	"source" "correction_source" NOT NULL,
	"key" text NOT NULL,
	"reviewed_head" text,
	"reason" "correction_without_run_reason" NOT NULL,
	"at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "correction_without_run_task_id_key_pk" PRIMARY KEY("task_id","key")
);
--> statement-breakpoint
CREATE INDEX "correction_without_run_line_at_idx" ON "correction_without_run" USING btree ("line_id","at");--> statement-breakpoint
CREATE INDEX "correction_without_run_team_idx" ON "correction_without_run" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "correction_without_run_workspace_idx" ON "correction_without_run" USING btree ("workspace_id");