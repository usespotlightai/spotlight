CREATE TABLE "dev_clock" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"ahead_ms" bigint NOT NULL,
	"moved_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "dev_clock_single_row" CHECK ("dev_clock"."id" = 1),
	CONSTRAINT "dev_clock_ahead" CHECK ("dev_clock"."ahead_ms" >= 0)
);
--> statement-breakpoint
-- now(), unless this connection is a dev-clock control plane's: then now() plus how far the dev clock runs ahead.
CREATE FUNCTION app_now() RETURNS timestamptz
LANGUAGE sql STABLE PARALLEL SAFE
AS $$
  SELECT CASE
    WHEN current_setting('spotlight.dev_clock', true) = 'on'
      THEN now() + coalesce((SELECT ahead_ms FROM dev_clock WHERE id = 1), 0) * interval '1 millisecond'
    ELSE now()
  END
$$;
--> statement-breakpoint
ALTER TABLE "event_delivery" ALTER COLUMN "due_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "event_outbox" ALTER COLUMN "recorded_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "idempotent_create" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "live_notice" ALTER COLUMN "recorded_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "review_delivery" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "harness_profile" ALTER COLUMN "updated_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "skill_definition" ALTER COLUMN "updated_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "terraform_state" ALTER COLUMN "updated_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "github_connection" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "avatar" ALTER COLUMN "updated_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "configuration_change" ALTER COLUMN "recorded_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "user_email" ALTER COLUMN "added_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "oidc_trust" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "signup_survey" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "team" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "team" ALTER COLUMN "updated_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "team_member" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "workspace" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "workspace" ALTER COLUMN "updated_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "workspace_invite" ALTER COLUMN "invited_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "workspace_member" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "hook_definition" ALTER COLUMN "updated_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "integration_definition" ALTER COLUMN "updated_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "line" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "line" ALTER COLUMN "updated_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "station" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "station" ALTER COLUMN "updated_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "replay_run_decision" ALTER COLUMN "decided_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "egress" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "runner_pool" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "runner_trust" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "used_token" ALTER COLUMN "used_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "run" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "run" ALTER COLUMN "queued_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "run" ALTER COLUMN "updated_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "run_journal_entry" ALTER COLUMN "received_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "run_usage" ALTER COLUMN "recorded_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "secret" ALTER COLUMN "updated_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "secret_data_key" ALTER COLUMN "issued_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "secret_value" ALTER COLUMN "stored_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "attachment_claim" ALTER COLUMN "claimed_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "chat" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "chat" ALTER COLUMN "updated_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "chat_attachment" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "task_proposal_attachment" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "task" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "task" ALTER COLUMN "updated_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "task_attachment" ALTER COLUMN "created_at" SET DEFAULT app_now();--> statement-breakpoint
ALTER TABLE "team_welcome" ALTER COLUMN "welcomed_at" SET DEFAULT app_now();