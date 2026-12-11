CREATE TYPE "public"."sent_back_measure" AS ENUM('own-work', 'replays');--> statement-breakpoint
ALTER TYPE "public"."outside_cause" ADD VALUE 'retry';--> statement-breakpoint
CREATE TABLE "own_work_judgment" (
	"replay_id" text NOT NULL,
	"original_run_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"task_id" text NOT NULL,
	"reference_run_id" text,
	"reference_stacks" text[] NOT NULL,
	"judging" jsonb NOT NULL,
	"pending" boolean NOT NULL,
	"requested_at" timestamp (3) with time zone NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "own_work_judgment_replay_id_original_run_id_pk" PRIMARY KEY("replay_id","original_run_id"),
	CONSTRAINT "own_work_judgment_pending_has_reference" CHECK (not "own_work_judgment"."pending" or "own_work_judgment"."reference_run_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "station_calibration" ADD COLUMN "sent_back_measure" "sent_back_measure" DEFAULT 'replays' NOT NULL;--> statement-breakpoint
CREATE INDEX "own_work_judgment_original_idx" ON "own_work_judgment" USING btree ("original_run_id");--> statement-breakpoint
-- Due a while after the deploy, so the code still running until it ends cannot read them by its older rules first and take them off the queue.
INSERT INTO "cause_unread_correction" ("correction_id", "due_at") SELECT "id", now() + interval '30 minutes' FROM "correction" WHERE "source" IN ('agent-review', 'message') AND "outside_cause" IS NULL ON CONFLICT DO NOTHING;