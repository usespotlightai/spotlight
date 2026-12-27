CREATE TYPE "public"."chat_renewal_reason" AS ENUM('size', 'quiet', 'harness');--> statement-breakpoint
CREATE TYPE "public"."chat_run_purpose" AS ENUM('answering', 'waking', 'summarizing');--> statement-breakpoint
CREATE TYPE "public"."chat_scope" AS ENUM('private', 'main', 'thread');--> statement-breakpoint
ALTER TYPE "public"."chat_message_kind" ADD VALUE 'task-ended';--> statement-breakpoint
ALTER TYPE "public"."chat_message_kind" ADD VALUE 'greeting';--> statement-breakpoint
ALTER TYPE "public"."chat_message_kind" ADD VALUE 'noted';--> statement-breakpoint
ALTER TYPE "public"."chat_message_kind" ADD VALUE 'wake-up';--> statement-breakpoint
ALTER TYPE "public"."chat_message_kind" ADD VALUE 'renewed';--> statement-breakpoint
ALTER TYPE "public"."chat_message_kind" ADD VALUE 'approval';--> statement-breakpoint
ALTER TYPE "public"."chat_message_kind" ADD VALUE 'decided';--> statement-breakpoint
ALTER TYPE "public"."notice_form" ADD VALUE 'asked';--> statement-breakpoint
ALTER TYPE "public"."notice_form" ADD VALUE 'name-agent';--> statement-breakpoint
ALTER TYPE "public"."task_note_form" ADD VALUE 'agent-talk';--> statement-breakpoint
ALTER TYPE "public"."voice" ADD VALUE 'agent';--> statement-breakpoint
CREATE TABLE "agent_charge" (
	"agent_id" text NOT NULL,
	"key" text NOT NULL,
	"month" text NOT NULL,
	"dollars" numeric(24, 12) NOT NULL,
	"state" text NOT NULL,
	"estimated" boolean NOT NULL,
	"charged_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "agent_charge_agent_id_key_pk" PRIMARY KEY("agent_id","key")
);
--> statement-breakpoint
CREATE TABLE "agent_spend" (
	"agent_id" text NOT NULL,
	"month" text NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"stopped" boolean NOT NULL,
	"announced" integer[] NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "agent_spend_agent_id_month_pk" PRIMARY KEY("agent_id","month")
);
--> statement-breakpoint
CREATE TABLE "agent" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"shape" text NOT NULL,
	"color" text NOT NULL,
	"prompt" text NOT NULL,
	"harness" text,
	"model" text,
	"effort" text,
	"repositories" text[],
	"tools" text[] NOT NULL,
	"task_lines" text[] NOT NULL,
	"task_filing" text NOT NULL,
	"max_open_tasks" integer NOT NULL,
	"monthly_ceiling" integer NOT NULL,
	"routines" jsonb NOT NULL,
	"paused" boolean NOT NULL,
	"managed_by" text NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "agent_known_values" CHECK ("agent"."shape" in ('flower', 'diamond', 'square', 'clover', 'star') and "agent"."color" in ('amber', 'red', 'blue', 'green', 'purple', 'pink', 'teal', 'orange', 'brown') and "agent"."task_filing" in ('automatic', 'propose') and "agent"."managed_by" in ('app', 'terraform')),
	CONSTRAINT "agent_model_on_harness" CHECK ("agent"."harness" is not null or ("agent"."model" is null and "agent"."effort" is null)),
	CONSTRAINT "agent_limits_positive" CHECK ("agent"."max_open_tasks" > 0 and "agent"."monthly_ceiling" > 0)
);
--> statement-breakpoint
CREATE TABLE "notebook" (
	"agent_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"version" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notebook_revision" (
	"agent_id" text NOT NULL,
	"number" integer NOT NULL,
	"body" text NOT NULL,
	"author_kind" text NOT NULL,
	"author_id" text NOT NULL,
	"written_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "notebook_revision_agent_id_number_pk" PRIMARY KEY("agent_id","number")
);
--> statement-breakpoint
CREATE TABLE "routine" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"author_kind" text NOT NULL,
	"author_id" text,
	"key" text,
	"declared_in" integer,
	"title" text NOT NULL,
	"instruction" text NOT NULL,
	"schedule" jsonb NOT NULL,
	"event" text,
	"place_kind" text NOT NULL,
	"place_reference" text,
	"person_id" text,
	"state" text NOT NULL,
	"next_due_at" timestamp (3) with time zone,
	"turns" integer NOT NULL,
	"failures" integer NOT NULL,
	"idle_turns" integer NOT NULL,
	"counted_wake_up_id" text,
	"created_at" timestamp (3) with time zone NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "routine_known_values" CHECK ("routine"."state" in ('active', 'paused', 'finished') and "routine"."author_kind" in ('agent', 'person', 'terraform') and "routine"."place_kind" in ('main', 'private', 'outside')),
	CONSTRAINT "routine_declared_with_key" CHECK (("routine"."key" is null) = ("routine"."declared_in" is null))
);
--> statement-breakpoint
CREATE TABLE "wake_up" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"place_kind" text NOT NULL,
	"place_reference" text,
	"person_id" text,
	"place_key" text NOT NULL,
	"state" text NOT NULL,
	"run_id" text,
	"outcome" text,
	"requested_at" timestamp (3) with time zone NOT NULL,
	"moved_at" timestamp (3) with time zone NOT NULL,
	"closed_at" timestamp (3) with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "wake_up_known_values" CHECK ("wake_up"."state" in ('waiting', 'admitted', 'started', 'ended', 'refused', 'cancelled', 'lapsed') and "wake_up"."place_kind" in ('main', 'private', 'outside')),
	CONSTRAINT "wake_up_outcome_when_ended" CHECK (("wake_up"."state" = 'ended') = ("wake_up"."outcome" is not null))
);
--> statement-breakpoint
CREATE TABLE "wake_up_cause" (
	"wake_up_id" text NOT NULL,
	"position" integer NOT NULL,
	"agent_id" text NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"subject" text NOT NULL,
	"instruction" text,
	"late" boolean NOT NULL,
	"routine_id" text,
	"happened" jsonb,
	CONSTRAINT "wake_up_cause_wake_up_id_position_pk" PRIMARY KEY("wake_up_id","position")
);
--> statement-breakpoint
CREATE TABLE "agent_slack_app" (
	"agent_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"slack_team_id" text NOT NULL,
	"name" text NOT NULL,
	"claimed_at" timestamp (3) with time zone,
	"app_id" text,
	"client_id" text,
	"client_secret" text,
	"signing_secret" text,
	"bot_user_id" text,
	"bot_token" text,
	"install_url" text,
	"removed_at" timestamp (3) with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "agent_slack_app_app_id_unique" UNIQUE("app_id")
);
--> statement-breakpoint
CREATE TABLE "slack_connection" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"slack_team_id" text NOT NULL,
	"slack_team_name" text NOT NULL,
	"token" text NOT NULL,
	"connected_by" text NOT NULL,
	"connected_at" timestamp (3) with time zone NOT NULL,
	"disconnected_at" timestamp (3) with time zone,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "artifact" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"chat_id" text NOT NULL,
	"agent_id" text,
	"title" text NOT NULL,
	"reader_id" text,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "artifact_chat_title_uidx" UNIQUE("chat_id","title"),
	CONSTRAINT "artifact_workspace_id_uidx" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE "artifact_version" (
	"artifact_id" text NOT NULL,
	"number" integer NOT NULL,
	"file_id" text NOT NULL,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"run_id" text NOT NULL,
	"published_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "artifact_version_artifact_id_number_pk" PRIMARY KEY("artifact_id","number"),
	CONSTRAINT "artifact_version_file_uidx" UNIQUE("file_id")
);
--> statement-breakpoint
CREATE TABLE "chat_reading" (
	"chat_id" text NOT NULL,
	"person_id" text NOT NULL,
	"read_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "chat_reading_chat_id_person_id_pk" PRIMARY KEY("chat_id","person_id")
);
--> statement-breakpoint
CREATE TABLE "chat_reply" (
	"run_id" text PRIMARY KEY NOT NULL,
	"chat_id" text NOT NULL,
	"body" text NOT NULL,
	"at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "attachment_claim" DROP CONSTRAINT "attachment_claim_one_holder";--> statement-breakpoint
DROP INDEX "chat_mark_finding_uidx";--> statement-breakpoint
ALTER TABLE "chat" ALTER COLUMN "started_by_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "chat" ALTER COLUMN "harness" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "attachment_claim" ADD COLUMN "artifact_id" text;--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "scope" "chat_scope" DEFAULT 'private' NOT NULL;--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "agent_id" text;--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "started_from" integer;--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "current_run_purpose" "chat_run_purpose";--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "renewing_for" "chat_renewal_reason";--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "session_tokens" integer;--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "session_window" integer;--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "last_run_ended_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "last_words_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "chat_mark" ADD COLUMN "agent_id" text;--> statement-breakpoint
ALTER TABLE "chat_mark" ADD COLUMN "via_team_id" text;--> statement-breakpoint
ALTER TABLE "chat_message" ADD COLUMN "task_ending" jsonb;--> statement-breakpoint
ALTER TABLE "chat_message" ADD COLUMN "wake_up" jsonb;--> statement-breakpoint
ALTER TABLE "chat_message" ADD COLUMN "renewal" jsonb;--> statement-breakpoint
ALTER TABLE "chat_message" ADD COLUMN "approval" jsonb;--> statement-breakpoint
ALTER TABLE "chat_message" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "follower_agent_id" text;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "follower_agent_name" text;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "agent_on_its_own" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "agent_answers_until" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "task_note" ADD COLUMN "agent_id" text;--> statement-breakpoint
ALTER TABLE "task_note" ADD COLUMN "agent_name" text;--> statement-breakpoint
ALTER TABLE "task_note" ADD COLUMN "tagged" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_charge" ADD CONSTRAINT "agent_charge_agent_id_month_agent_spend_agent_id_month_fk" FOREIGN KEY ("agent_id","month") REFERENCES "public"."agent_spend"("agent_id","month") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notebook_revision" ADD CONSTRAINT "notebook_revision_agent_id_notebook_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."notebook"("agent_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wake_up_cause" ADD CONSTRAINT "wake_up_cause_wake_up_id_wake_up_id_fk" FOREIGN KEY ("wake_up_id") REFERENCES "public"."wake_up"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_version" ADD CONSTRAINT "artifact_version_artifact_id_artifact_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifact"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reading" ADD CONSTRAINT "chat_reading_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reply" ADD CONSTRAINT "chat_reply_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_charge_key_idx" ON "agent_charge" USING btree ("key");--> statement-breakpoint
CREATE INDEX "agent_charge_month_idx" ON "agent_charge" USING btree ("agent_id","month");--> statement-breakpoint
CREATE INDEX "agent_charge_reserved_idx" ON "agent_charge" USING btree ("charged_at") WHERE "agent_charge"."state" = 'reserved';--> statement-breakpoint
CREATE INDEX "agent_spend_stopped_idx" ON "agent_spend" USING btree ("month") WHERE "agent_spend"."stopped";--> statement-breakpoint
CREATE UNIQUE INDEX "agent_team_key_idx" ON "agent" USING btree ("team_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_workspace_name_idx" ON "agent" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "routine_agent_key_idx" ON "routine" USING btree ("agent_id","key") WHERE "routine"."key" is not null;--> statement-breakpoint
CREATE INDEX "routine_agent_idx" ON "routine" USING btree ("agent_id","created_at");--> statement-breakpoint
CREATE INDEX "routine_due_idx" ON "routine" USING btree ("next_due_at") WHERE "routine"."next_due_at" is not null;--> statement-breakpoint
CREATE INDEX "routine_event_idx" ON "routine" USING btree ("team_id","event") WHERE "routine"."event" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "wake_up_waiting_idx" ON "wake_up" USING btree ("agent_id","place_key") WHERE "wake_up"."state" = 'waiting';--> statement-breakpoint
CREATE UNIQUE INDEX "wake_up_in_flight_idx" ON "wake_up" USING btree ("agent_id") WHERE "wake_up"."state" in ('admitted', 'started');--> statement-breakpoint
CREATE UNIQUE INDEX "wake_up_run_idx" ON "wake_up" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "wake_up_agent_idx" ON "wake_up" USING btree ("agent_id","requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "wake_up_cause_occurrence_idx" ON "wake_up_cause" USING btree ("agent_id","key");--> statement-breakpoint
CREATE INDEX "agent_slack_app_workspace" ON "agent_slack_app" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "artifact_agent_idx" ON "artifact" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "artifact_team_idx" ON "artifact" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "chat_reply_chat_idx" ON "chat_reply" USING btree ("chat_id","at");--> statement-breakpoint
ALTER TABLE "attachment_claim" ADD CONSTRAINT "attachment_claim_artifact_fk" FOREIGN KEY ("workspace_id","artifact_id") REFERENCES "public"."artifact"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachment_claim_artifact_idx" ON "attachment_claim" USING btree ("artifact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_agent_main_uidx" ON "chat" USING btree ("agent_id") WHERE "chat"."scope" = 'main';--> statement-breakpoint
CREATE INDEX "chat_agent_idx" ON "chat" USING btree ("agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_thread_started_from_uidx" ON "chat" USING btree ("agent_id","started_from") WHERE "chat"."started_from" is not null;--> statement-breakpoint
CREATE INDEX "chat_large_session_idx" ON "chat" USING btree ("last_run_ended_at") WHERE "chat"."agent_id" is not null and "chat"."session_id" is not null and "chat"."current_run_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_mark_agent_finding_uidx" ON "chat_mark" USING btree ("workspace_id","kind","value","agent_id") WHERE "chat_mark"."finds" and "chat_mark"."agent_id" is not null;--> statement-breakpoint
CREATE INDEX "task_agent_answers_until_idx" ON "task" USING btree ("agent_answers_until") WHERE "task"."agent_answers_until" is not null;--> statement-breakpoint
CREATE INDEX "task_follower_agent_idx" ON "task" USING btree ("follower_agent_id","created_at") WHERE "task"."follower_agent_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_mark_finding_uidx" ON "chat_mark" USING btree ("workspace_id","kind","value") WHERE "chat_mark"."finds" and "chat_mark"."agent_id" is null;--> statement-breakpoint
ALTER TABLE "attachment_claim" ADD CONSTRAINT "attachment_claim_one_holder" CHECK (num_nonnulls("attachment_claim"."task_id", "attachment_claim"."chat_id", "attachment_claim"."artifact_id") = 1);--> statement-breakpoint
ALTER TABLE "chat" ADD CONSTRAINT "chat_private_is_somebodys" CHECK ("chat"."scope" <> 'private' or "chat"."started_by_id" is not null);--> statement-breakpoint
ALTER TABLE "chat" ADD CONSTRAINT "chat_only_a_thread_starts_from_a_message" CHECK ("chat"."started_from" is null or "chat"."scope" = 'thread');--> statement-breakpoint
ALTER TABLE "chat" ADD CONSTRAINT "chat_shared_names_an_agent" CHECK ("chat"."scope" = 'private' or "chat"."agent_id" is not null);--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_task_ended_names_an_ending" CHECK (("chat_message"."kind"::text = 'task-ended') = ("chat_message"."task_ending" is not null));--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_wake_up_names_a_cause" CHECK (("chat_message"."kind"::text = 'wake-up') = ("chat_message"."wake_up" is not null));--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_renewed_has_a_summary" CHECK (("chat_message"."kind"::text = 'renewed') = ("chat_message"."renewal" is not null));--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_approval_has_its_request" CHECK (("chat_message"."kind"::text = 'approval') = ("chat_message"."approval" is not null));--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_follower_has_a_name" CHECK (("task"."follower_agent_id" is null) = ("task"."follower_agent_name" is null));--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_agent_answers_when_it_follows" CHECK ("task"."agent_answers_until" is null or "task"."follower_agent_id" is not null);