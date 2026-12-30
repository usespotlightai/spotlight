CREATE TYPE "public"."goal_state" AS ENUM('proposed', 'active', 'achieved', 'stopped', 'dismissed');--> statement-breakpoint
CREATE TABLE "goal" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"chat_id" text NOT NULL,
	"proposed_by_run_id" text NOT NULL,
	"title" text NOT NULL,
	"done_when" text NOT NULL,
	"line_ids" text[] NOT NULL,
	"budget_dollars" integer NOT NULL,
	"wanted_done_when" text,
	"wanted_line_ids" text[],
	"wanted_budget_dollars" integer,
	"plan" text NOT NULL,
	"state" "goal_state" NOT NULL,
	"approved_by_id" text,
	"report" text,
	"proposed_at" timestamp (3) with time zone NOT NULL,
	"ended_at" timestamp (3) with time zone,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "goal_wants_all_terms_or_none" CHECK (("goal"."wanted_done_when" is null) = ("goal"."wanted_line_ids" is null) and ("goal"."wanted_done_when" is null) = ("goal"."wanted_budget_dollars" is null)),
	CONSTRAINT "goal_has_an_approver_once_approved" CHECK (("goal"."state"::text in ('proposed', 'dismissed')) = ("goal"."approved_by_id" is null)),
	CONSTRAINT "goal_reports_once_achieved" CHECK (("goal"."state"::text = 'achieved') = ("goal"."report" is not null))
);
--> statement-breakpoint
CREATE TABLE "goal_task" (
	"goal_id" text NOT NULL,
	"task_id" text NOT NULL,
	CONSTRAINT "goal_task_goal_id_task_id_pk" PRIMARY KEY("goal_id","task_id")
);
--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "goal_id" text;--> statement-breakpoint
ALTER TABLE "goal_task" ADD CONSTRAINT "goal_task_goal_id_goal_id_fk" FOREIGN KEY ("goal_id") REFERENCES "public"."goal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "goal_team_idx" ON "goal" USING btree ("team_id","proposed_at");--> statement-breakpoint
CREATE INDEX "goal_agent_idx" ON "goal" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "goal_task_task_idx" ON "goal_task" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "task_goal_idx" ON "task" USING btree ("goal_id","created_at") WHERE "task"."goal_id" is not null;