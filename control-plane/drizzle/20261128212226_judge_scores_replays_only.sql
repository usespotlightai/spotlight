ALTER TYPE "public"."replay_judging_failure" ADD VALUE 'no-reference' BEFORE 'request-failed';--> statement-breakpoint
ALTER TABLE "judging" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "score" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "claims_revision" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "claims_source" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "judge_disagreement" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "judge_claims_pull_request" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "judging" CASCADE;--> statement-breakpoint
DROP TABLE "score" CASCADE;--> statement-breakpoint
DROP TABLE "claims_revision" CASCADE;--> statement-breakpoint
DROP TABLE "claims_source" CASCADE;--> statement-breakpoint
DROP TABLE "judge_disagreement" CASCADE;--> statement-breakpoint
DROP TABLE "judge_claims_pull_request" CASCADE;--> statement-breakpoint
ALTER TABLE "station_search_schedule" ALTER COLUMN "last_skip_reason" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."search_skip_reason";--> statement-breakpoint
CREATE TYPE "public"."search_skip_reason" AS ENUM('no-agent', 'set-too-small', 'no-fresh-held-out', 'ceiling-too-low', 'noisy', 'judge-unstable', 'flaky-checks', 'no-headroom', 'monthly-ceiling', 'pull-request-open', 'cooldown');--> statement-breakpoint
ALTER TABLE "station_search_schedule" ALTER COLUMN "last_skip_reason" SET DATA TYPE "public"."search_skip_reason" USING "last_skip_reason"::"public"."search_skip_reason";--> statement-breakpoint
ALTER TABLE "inbox_request" ALTER COLUMN "form" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."inbox_request_form";--> statement-breakpoint
CREATE TYPE "public"."inbox_request_form" AS ENUM('memories', 'alert');--> statement-breakpoint
ALTER TABLE "inbox_request" ALTER COLUMN "form" SET DATA TYPE "public"."inbox_request_form" USING "form"::"public"."inbox_request_form";--> statement-breakpoint
ALTER TABLE "change_judging" ALTER COLUMN "reference_run_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_candidate" ALTER COLUMN "claims" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_candidate" ALTER COLUMN "pass_threshold" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "change_judging" ADD COLUMN "reference_stacks" text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_set_entry" ADD COLUMN "reference_run_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "replay_set_entry" ADD COLUMN "reference_stacks" text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "side_by_side_judging" ADD COLUMN "reference_stacks" text[] NOT NULL;--> statement-breakpoint
CREATE INDEX "assist_session_purpose_status_idx" ON "assist_session" USING btree ("purpose","status");--> statement-breakpoint
ALTER TABLE "replay" DROP COLUMN "judges";--> statement-breakpoint
ALTER TABLE "replay_check" DROP COLUMN "judge";--> statement-breakpoint
ALTER TABLE "inbox_request" DROP COLUMN "asks";--> statement-breakpoint
ALTER TABLE "inbox_request" DROP COLUMN "asked_of_id";--> statement-breakpoint
DROP TYPE "public"."judging_failure";--> statement-breakpoint
DROP TYPE "public"."score_origin";--> statement-breakpoint
DROP TYPE "public"."claims_revision_end_reason";--> statement-breakpoint
DROP TYPE "public"."claims_revision_outcome";--> statement-breakpoint
DROP TYPE "public"."claims_revision_trigger";--> statement-breakpoint
DROP TYPE "public"."judge_disagreement_withdrawal_reason";--> statement-breakpoint
DROP TYPE "public"."judge_label_source";--> statement-breakpoint
DROP TYPE "public"."judge_claims_pull_request_state";--> statement-breakpoint
DROP TYPE "public"."judge_claims_trigger";