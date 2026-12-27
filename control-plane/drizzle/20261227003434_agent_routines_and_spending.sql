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
ALTER TABLE "agent_charge" ADD CONSTRAINT "agent_charge_agent_id_month_agent_spend_agent_id_month_fk" FOREIGN KEY ("agent_id","month") REFERENCES "public"."agent_spend"("agent_id","month") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notebook_revision" ADD CONSTRAINT "notebook_revision_agent_id_notebook_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."notebook"("agent_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wake_up_cause" ADD CONSTRAINT "wake_up_cause_wake_up_id_wake_up_id_fk" FOREIGN KEY ("wake_up_id") REFERENCES "public"."wake_up"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_charge_key_idx" ON "agent_charge" USING btree ("key");--> statement-breakpoint
CREATE INDEX "agent_charge_month_idx" ON "agent_charge" USING btree ("agent_id","month");--> statement-breakpoint
CREATE INDEX "agent_charge_reserved_idx" ON "agent_charge" USING btree ("charged_at") WHERE "agent_charge"."state" = 'reserved';--> statement-breakpoint
CREATE INDEX "agent_spend_stopped_idx" ON "agent_spend" USING btree ("month") WHERE "agent_spend"."stopped";--> statement-breakpoint
CREATE UNIQUE INDEX "routine_agent_key_idx" ON "routine" USING btree ("agent_id","key") WHERE "routine"."key" is not null;--> statement-breakpoint
CREATE INDEX "routine_agent_idx" ON "routine" USING btree ("agent_id","created_at");--> statement-breakpoint
CREATE INDEX "routine_due_idx" ON "routine" USING btree ("next_due_at") WHERE "routine"."next_due_at" is not null;--> statement-breakpoint
CREATE INDEX "routine_event_idx" ON "routine" USING btree ("team_id","event") WHERE "routine"."event" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "wake_up_waiting_idx" ON "wake_up" USING btree ("agent_id","place_key") WHERE "wake_up"."state" = 'waiting';--> statement-breakpoint
CREATE UNIQUE INDEX "wake_up_in_flight_idx" ON "wake_up" USING btree ("agent_id") WHERE "wake_up"."state" in ('admitted', 'started');--> statement-breakpoint
CREATE UNIQUE INDEX "wake_up_run_idx" ON "wake_up" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "wake_up_agent_idx" ON "wake_up" USING btree ("agent_id","requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "wake_up_cause_occurrence_idx" ON "wake_up_cause" USING btree ("agent_id","key");