CREATE TABLE "usage_limit_hold" (
	"workspace_id" text NOT NULL,
	"harness" text NOT NULL,
	"since" timestamp (3) with time zone NOT NULL,
	"until" timestamp (3) with time zone NOT NULL,
	"strikes" integer NOT NULL,
	"probe_run_id" text,
	"probed_at" timestamp (3) with time zone,
	"probe_passed_at" timestamp (3) with time zone,
	"opens_at" timestamp (3) with time zone NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "usage_limit_hold_workspace_id_harness_pk" PRIMARY KEY("workspace_id","harness"),
	CONSTRAINT "usage_limit_hold_strikes_positive" CHECK ("usage_limit_hold"."strikes" >= 1),
	CONSTRAINT "usage_limit_hold_passed_probe" CHECK ("usage_limit_hold"."probe_passed_at" is null or "usage_limit_hold"."probe_run_id" is not null),
	CONSTRAINT "usage_limit_hold_probe_whole" CHECK (("usage_limit_hold"."probe_run_id" is null) = ("usage_limit_hold"."probed_at" is null))
);
--> statement-breakpoint
ALTER TABLE "run" ADD COLUMN "waits_out_usage_limits" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "run" ADD COLUMN "limited_attempts" integer[] DEFAULT '{}'::integer[] NOT NULL;--> statement-breakpoint
-- Runs still open that work a task or chat, or draft for an assist session, wait out usage limits from now on (R11-P3-4).
UPDATE "run" SET "waits_out_usage_limits" = true WHERE "state" NOT IN ('completed', 'failed', 'cancelled') AND (("requester_owner" = 'work' AND "requester_kind" IN ('task', 'chat')) OR ("requester_owner" = 'assist' AND "requester_kind" = 'session'));