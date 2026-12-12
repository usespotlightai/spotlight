CREATE TYPE "public"."memory_proposal_state" AS ENUM('proposed', 'accepted', 'opened', 'merged', 'closed');--> statement-breakpoint
CREATE TYPE "public"."memory_pull_request_state" AS ENUM('open', 'closing', 'merged', 'closed');--> statement-breakpoint
CREATE TABLE "memory_proposal" (
	"id" text PRIMARY KEY NOT NULL,
	"set_id" text NOT NULL,
	"position" integer NOT NULL,
	"body" text NOT NULL,
	"team_id" text NOT NULL,
	"line_id" text,
	"station_id" text,
	"repository" text,
	"paths" jsonb NOT NULL,
	"task_id" text NOT NULL,
	"run_id" text NOT NULL,
	"steps" jsonb NOT NULL,
	"notes" jsonb NOT NULL,
	"forgets" text,
	"forget_reason" text,
	"recorded_at" timestamp (3) with time zone NOT NULL,
	"state" "memory_proposal_state" DEFAULT 'proposed' NOT NULL,
	"pull_request_repository" text,
	"pull_request_url" text,
	"written_set_id" text,
	"written_name" text,
	"settled_at" timestamp (3) with time zone,
	"closed_by_id" text,
	"accepted_by_id" text,
	"accepted_at" timestamp (3) with time zone,
	"unwritable" boolean DEFAULT false NOT NULL,
	CONSTRAINT "memory_proposal_position_not_negative" CHECK ("memory_proposal"."position" >= 0),
	CONSTRAINT "memory_proposal_forgets_with_reason" CHECK (("memory_proposal"."forgets" is null) = ("memory_proposal"."forget_reason" is null)),
	CONSTRAINT "memory_proposal_written_whole" CHECK (("memory_proposal"."written_set_id" is null) = ("memory_proposal"."written_name" is null) and ("memory_proposal"."written_set_id" is null) = ("memory_proposal"."pull_request_url" is null) and ("memory_proposal"."pull_request_url" is null) = ("memory_proposal"."pull_request_repository" is null)),
	CONSTRAINT "memory_proposal_opened_has_pull_request" CHECK ("memory_proposal"."state" <> 'opened' or "memory_proposal"."pull_request_url" is not null),
	CONSTRAINT "memory_proposal_unwritable_only_accepted" CHECK (not "memory_proposal"."unwritable" or "memory_proposal"."state" = 'accepted'),
	CONSTRAINT "memory_proposal_accepted_has_no_pull_request" CHECK ("memory_proposal"."state" <> 'accepted' or "memory_proposal"."pull_request_url" is null),
	CONSTRAINT "memory_proposal_settled_matches_state" CHECK (("memory_proposal"."state" in ('merged', 'closed')) = ("memory_proposal"."settled_at" is not null) and ("memory_proposal"."closed_by_id" is null or "memory_proposal"."state" = 'closed')),
	CONSTRAINT "memory_proposal_accepted_whole" CHECK (("memory_proposal"."accepted_by_id" is null) = ("memory_proposal"."accepted_at" is null)),
	CONSTRAINT "memory_proposal_accepted_matches_state" CHECK (("memory_proposal"."state" <> 'proposed' or "memory_proposal"."accepted_by_id" is null) and ("memory_proposal"."state" not in ('accepted', 'opened', 'merged') or "memory_proposal"."accepted_by_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "memory_proposal_set" (
	"id" text PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"discarded" boolean DEFAULT false NOT NULL,
	"drafting" boolean DEFAULT false NOT NULL,
	"stalled" boolean DEFAULT false NOT NULL,
	"draft_failures" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"job_attempts" integer DEFAULT 0 NOT NULL,
	"job_due_at" timestamp (3) with time zone,
	"waiting_since" timestamp (3) with time zone,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "memory_proposal_set_attempts_not_negative" CHECK ("memory_proposal_set"."job_attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "memory_pull_request" (
	"set_id" text NOT NULL,
	"repository" text NOT NULL,
	"branch" text NOT NULL,
	"number" integer NOT NULL,
	"url" text NOT NULL,
	"state" "memory_pull_request_state" NOT NULL,
	"held" boolean DEFAULT false NOT NULL,
	CONSTRAINT "memory_pull_request_set_id_url_pk" PRIMARY KEY("set_id","url")
);
--> statement-breakpoint
CREATE TABLE "memory_use" (
	"revision_id" text NOT NULL,
	"run_id" text NOT NULL,
	"via" "memory_use_via" NOT NULL,
	"at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "memory_use_revision_id_run_id_via_pk" PRIMARY KEY("revision_id","run_id","via")
);
--> statement-breakpoint
ALTER TABLE "replay_candidate" ADD COLUMN "planned_memories" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "memory_proposal" ADD CONSTRAINT "memory_proposal_set_id_memory_proposal_set_id_fk" FOREIGN KEY ("set_id") REFERENCES "public"."memory_proposal_set"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_pull_request" ADD CONSTRAINT "memory_pull_request_set_id_memory_proposal_set_id_fk" FOREIGN KEY ("set_id") REFERENCES "public"."memory_proposal_set"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_use" ADD CONSTRAINT "memory_use_revision_id_memory_revision_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."memory_revision"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "memory_proposal_position_idx" ON "memory_proposal" USING btree ("set_id","position");--> statement-breakpoint
CREATE INDEX "memory_proposal_settled_idx" ON "memory_proposal" USING btree ("team_id","state","settled_at");--> statement-breakpoint
CREATE INDEX "memory_proposal_pull_request_idx" ON "memory_proposal" USING btree ("pull_request_url");--> statement-breakpoint
CREATE INDEX "memory_proposal_unwritable_idx" ON "memory_proposal" USING btree ("team_id") WHERE "memory_proposal"."unwritable";--> statement-breakpoint
CREATE UNIQUE INDEX "memory_proposal_set_task_idx" ON "memory_proposal_set" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "memory_proposal_set_stalled_idx" ON "memory_proposal_set" USING btree ("id") WHERE "memory_proposal_set"."stalled";--> statement-breakpoint
CREATE INDEX "memory_proposal_set_drafting_idx" ON "memory_proposal_set" USING btree ("job_due_at") WHERE "memory_proposal_set"."drafting";--> statement-breakpoint
CREATE UNIQUE INDEX "memory_pull_request_branch_idx" ON "memory_pull_request" USING btree ("set_id","repository","branch");--> statement-breakpoint
CREATE UNIQUE INDEX "memory_pull_request_current_idx" ON "memory_pull_request" USING btree ("set_id","repository") WHERE "memory_pull_request"."state" in ('open', 'closing');--> statement-breakpoint
CREATE INDEX "memory_pull_request_url_idx" ON "memory_pull_request" USING btree ("url");--> statement-breakpoint
CREATE INDEX "memory_use_run_idx" ON "memory_use" USING btree ("run_id","at");