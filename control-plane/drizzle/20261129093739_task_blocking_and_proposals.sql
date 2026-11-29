CREATE TYPE "public"."task_proposal_state" AS ENUM('open', 'accepted', 'created', 'dismissed', 'replaced');--> statement-breakpoint
ALTER TYPE "public"."inbox_request_form" ADD VALUE 'task-proposals';--> statement-breakpoint
CREATE TABLE "task_proposal" (
	"task_id" text NOT NULL,
	"number" integer NOT NULL,
	"run_id" text NOT NULL,
	"proposed_at" timestamp (3) with time zone NOT NULL,
	"line_id" text NOT NULL,
	"station_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"base" text,
	"state" "task_proposal_state" NOT NULL,
	"created_task_id" text,
	"decided_at" timestamp (3) with time zone,
	"blocked_by" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"blocked_by_tasks" text[] DEFAULT '{}'::text[] NOT NULL,
	CONSTRAINT "task_proposal_task_id_number_pk" PRIMARY KEY("task_id","number"),
	CONSTRAINT "task_proposal_number_positive" CHECK ("task_proposal"."number" >= 1),
	CONSTRAINT "task_proposal_created_names_a_task" CHECK (("task_proposal"."state"::text = 'created') = ("task_proposal"."created_task_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "task_proposal_attachment" (
	"id" text PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"number" integer NOT NULL,
	"place" integer NOT NULL,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_proposal_attachment_place_not_negative" CHECK ("task_proposal_attachment"."place" >= 0),
	CONSTRAINT "task_proposal_attachment_size_not_negative" CHECK ("task_proposal_attachment"."size" >= 0)
);
--> statement-breakpoint
CREATE TABLE "task_proposal_set" (
	"task_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"version" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "proposed_by_task_id" text;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "proposed_by_number" integer;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "blocked_by" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "completed_blockers" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "task_proposal" ADD CONSTRAINT "task_proposal_task_id_task_proposal_set_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task_proposal_set"("task_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_proposal_attachment" ADD CONSTRAINT "task_proposal_attachment_proposal_fk" FOREIGN KEY ("task_id","number") REFERENCES "public"."task_proposal"("task_id","number") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_proposal_run_idx" ON "task_proposal" USING btree ("task_id","run_id");--> statement-breakpoint
CREATE INDEX "task_proposal_attachment_proposal_idx" ON "task_proposal_attachment" USING btree ("task_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "task_proposed_by_uidx" ON "task" USING btree ("proposed_by_task_id","proposed_by_number");--> statement-breakpoint
CREATE INDEX "task_blocked_by_idx" ON "task" USING gin ("blocked_by") WHERE cardinality("task"."blocked_by") > 0;--> statement-breakpoint
CREATE INDEX "task_completed_blockers_idx" ON "task" USING gin ("completed_blockers") WHERE cardinality("task"."completed_blockers") > 0;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_proposed_in_names_both" CHECK (("task"."proposed_in_chat_id" is null) = ("task"."proposed_in_position" is null));--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_proposed_by_names_both" CHECK (("task"."proposed_by_task_id" is null) = ("task"."proposed_by_number" is null));--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_proposed_once" CHECK ("task"."proposed_in_chat_id" is null or "task"."proposed_by_task_id" is null);