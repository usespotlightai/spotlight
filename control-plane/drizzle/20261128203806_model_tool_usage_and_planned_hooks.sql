CREATE TYPE "public"."run_usage_unknown_reason" AS ENUM('journal-unreadable', 'usage-entry-unreadable', 'recording-failed');--> statement-breakpoint
CREATE TABLE "run_usage_due" (
	"run_id" text PRIMARY KEY NOT NULL,
	"noted_at" timestamp (3) with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "run_usage_due_attempts_not_negative" CHECK ("run_usage_due"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "run_usage_sweep" (
	"sweep" text PRIMARY KEY NOT NULL,
	"swept_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_run_spend" RENAME COLUMN "cost" TO "harness_cost";--> statement-breakpoint
ALTER TABLE "chat_run_spend" RENAME COLUMN "currency" TO "harness_currency";--> statement-breakpoint
ALTER TABLE "run_fact" RENAME COLUMN "cost" TO "harness_cost";--> statement-breakpoint
ALTER TABLE "run_fact" RENAME COLUMN "currency" TO "harness_currency";--> statement-breakpoint
ALTER TABLE "run_record" RENAME COLUMN "cost" TO "harness_cost";--> statement-breakpoint
ALTER TABLE "run_record" RENAME COLUMN "currency" TO "harness_currency";--> statement-breakpoint
ALTER TABLE "replay_entry" RENAME COLUMN "cost_amount" TO "harness_cost_amount";--> statement-breakpoint
ALTER TABLE "replay_entry" RENAME COLUMN "cost_currency" TO "harness_cost_currency";--> statement-breakpoint
ALTER TABLE "run_usage" RENAME COLUMN "cost" TO "harness_cost";--> statement-breakpoint
ALTER TABLE "run_usage" RENAME COLUMN "currency" TO "harness_currency";--> statement-breakpoint
ALTER TABLE "chat_run_spend" DROP CONSTRAINT "chat_run_spend_currency_code";--> statement-breakpoint
ALTER TABLE "run_fact" DROP CONSTRAINT "run_fact_currency_code";--> statement-breakpoint
ALTER TABLE "run_record" DROP CONSTRAINT "run_record_currency_code";--> statement-breakpoint
ALTER TABLE "replay_entry" DROP CONSTRAINT "replay_entry_cost_currency_code";--> statement-breakpoint
ALTER TABLE "run_usage" DROP CONSTRAINT "run_usage_currency_code";--> statement-breakpoint
ALTER TABLE "run_usage" ALTER COLUMN "steps" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "run_usage" ALTER COLUMN "steps" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "run_usage" ALTER COLUMN "errors" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "run_usage" ALTER COLUMN "errors" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "run_usage" ALTER COLUMN "changed_lines" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "run_usage" ALTER COLUMN "changed_lines" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "run_usage" ALTER COLUMN "tools" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "run_usage" ALTER COLUMN "tools" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_run_spend" ADD COLUMN "metered_calls" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_run_spend" ADD COLUMN "metered_cost" numeric(24, 12);--> statement-breakpoint
ALTER TABLE "chat_run_spend" ADD COLUMN "metered_currency" text;--> statement-breakpoint
ALTER TABLE "run_fact" ADD COLUMN "metered_calls" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "run_fact" ADD COLUMN "metered_input_tokens" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "run_fact" ADD COLUMN "metered_output_tokens" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "run_fact" ADD COLUMN "metered_cost" numeric(24, 12);--> statement-breakpoint
ALTER TABLE "run_fact" ADD COLUMN "metered_currency" text;--> statement-breakpoint
ALTER TABLE "run_record" ADD COLUMN "metered_calls" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "run_record" ADD COLUMN "metered_input_tokens" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "run_record" ADD COLUMN "metered_output_tokens" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "run_record" ADD COLUMN "metered_cost" numeric(24, 12);--> statement-breakpoint
ALTER TABLE "run_record" ADD COLUMN "metered_currency" text;--> statement-breakpoint
ALTER TABLE "poll_cursor" ADD COLUMN "handled" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_candidate" ADD COLUMN "planned_hooks" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_entry" ADD COLUMN "metered_calls" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_entry" ADD COLUMN "metered_input_tokens" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_entry" ADD COLUMN "metered_output_tokens" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_entry" ADD COLUMN "metered_cost_amount" numeric(24, 12);--> statement-breakpoint
ALTER TABLE "replay_entry" ADD COLUMN "metered_cost_currency" text;--> statement-breakpoint
ALTER TABLE "replay_entry" ADD COLUMN "run_spent" jsonb;--> statement-breakpoint
ALTER TABLE "replay_entry" ADD COLUMN "skipped_hooks" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_entry" ADD COLUMN "skipped_hooks_attempt" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "run_journal_entry" ADD COLUMN "occurrence" text;--> statement-breakpoint
ALTER TABLE "run_usage" ADD COLUMN "metered" jsonb DEFAULT '{"calls":0,"inputTokens":0,"outputTokens":0,"costs":[],"unpriced":0}'::jsonb;--> statement-breakpoint
ALTER TABLE "run_usage" ADD COLUMN "spent" jsonb;--> statement-breakpoint
ALTER TABLE "run_usage" ADD COLUMN "unknown_because" "run_usage_unknown_reason";--> statement-breakpoint
ALTER TABLE "run_usage_due" ADD CONSTRAINT "run_usage_due_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "run_usage_due_noted_idx" ON "run_usage_due" USING btree ("noted_at");--> statement-breakpoint
CREATE INDEX "run_ended_updated_idx" ON "run" USING btree ("updated_at") WHERE "run"."ended_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "run_journal_entry_occurrence_idx" ON "run_journal_entry" USING btree ("run_id","occurrence") WHERE "run_journal_entry"."occurrence" is not null;--> statement-breakpoint
CREATE INDEX "run_usage_recorded_idx" ON "run_usage" USING btree ("recorded_at","run_id");--> statement-breakpoint
ALTER TABLE "chat_run_spend" ADD CONSTRAINT "chat_run_spend_harness_currency_code" CHECK ("chat_run_spend"."harness_currency" ~ '^[A-Z]{3}$');--> statement-breakpoint
ALTER TABLE "chat_run_spend" ADD CONSTRAINT "chat_run_spend_metered_currency_code" CHECK ("chat_run_spend"."metered_currency" ~ '^[A-Z]{3}$');--> statement-breakpoint
ALTER TABLE "chat_run_spend" ADD CONSTRAINT "chat_run_spend_metered_cost_paired" CHECK (("chat_run_spend"."metered_cost" is null) = ("chat_run_spend"."metered_currency" is null));--> statement-breakpoint
ALTER TABLE "run_fact" ADD CONSTRAINT "run_fact_harness_currency_code" CHECK ("run_fact"."harness_currency" ~ '^[A-Z]{3}$');--> statement-breakpoint
ALTER TABLE "run_fact" ADD CONSTRAINT "run_fact_metered_currency_code" CHECK ("run_fact"."metered_currency" ~ '^[A-Z]{3}$');--> statement-breakpoint
ALTER TABLE "run_fact" ADD CONSTRAINT "run_fact_metered_cost_paired" CHECK (("run_fact"."metered_cost" is null) = ("run_fact"."metered_currency" is null));--> statement-breakpoint
ALTER TABLE "run_record" ADD CONSTRAINT "run_record_harness_currency_code" CHECK ("run_record"."harness_currency" ~ '^[A-Z]{3}$');--> statement-breakpoint
ALTER TABLE "run_record" ADD CONSTRAINT "run_record_metered_currency_code" CHECK ("run_record"."metered_currency" ~ '^[A-Z]{3}$');--> statement-breakpoint
ALTER TABLE "run_record" ADD CONSTRAINT "run_record_metered_cost_paired" CHECK (("run_record"."metered_cost" is null) = ("run_record"."metered_currency" is null));--> statement-breakpoint
ALTER TABLE "replay_entry" ADD CONSTRAINT "replay_entry_harness_cost_currency_code" CHECK ("replay_entry"."harness_cost_currency" ~ '^[A-Z]{3}$');--> statement-breakpoint
ALTER TABLE "replay_entry" ADD CONSTRAINT "replay_entry_metered_cost_currency_code" CHECK ("replay_entry"."metered_cost_currency" ~ '^[A-Z]{3}$');--> statement-breakpoint
ALTER TABLE "replay_entry" ADD CONSTRAINT "replay_entry_metered_cost_paired" CHECK (("replay_entry"."metered_cost_amount" is null) = ("replay_entry"."metered_cost_currency" is null));--> statement-breakpoint
ALTER TABLE "run_usage" ADD CONSTRAINT "run_usage_harness_currency_code" CHECK ("run_usage"."harness_currency" ~ '^[A-Z]{3}$');--> statement-breakpoint
ALTER TABLE "run_usage" ADD CONSTRAINT "run_usage_measured_or_unknown" CHECK (("run_usage"."unknown_because" is null and "run_usage"."steps" is not null and "run_usage"."errors" is not null and "run_usage"."changed_lines" is not null and "run_usage"."tools" is not null and "run_usage"."metered" is not null) or ("run_usage"."unknown_because" is not null and "run_usage"."ms" is null and "run_usage"."steps" is null and "run_usage"."errors" is null and "run_usage"."changed_lines" is null and "run_usage"."context_tokens" is null and "run_usage"."context_window" is null and "run_usage"."harness_cost" is null and "run_usage"."harness_currency" is null and "run_usage"."input_tokens" is null and "run_usage"."output_tokens" is null and "run_usage"."cache_read_tokens" is null and "run_usage"."cache_write_tokens" is null and "run_usage"."tools" is null and "run_usage"."metered" is null and "run_usage"."spent" is null));