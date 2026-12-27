ALTER TYPE "public"."notice_form" ADD VALUE 'asked';--> statement-breakpoint
ALTER TYPE "public"."notice_form" ADD VALUE 'name-agent';--> statement-breakpoint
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
DROP INDEX "chat_mark_finding_uidx";--> statement-breakpoint
ALTER TABLE "chat_mark" ADD COLUMN "agent_id" text;--> statement-breakpoint
ALTER TABLE "chat_mark" ADD COLUMN "via_team_id" text;--> statement-breakpoint
CREATE INDEX "agent_slack_app_workspace" ON "agent_slack_app" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_mark_agent_finding_uidx" ON "chat_mark" USING btree ("workspace_id","kind","value","agent_id") WHERE "chat_mark"."finds" and "chat_mark"."agent_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_mark_finding_uidx" ON "chat_mark" USING btree ("workspace_id","kind","value") WHERE "chat_mark"."finds" and "chat_mark"."agent_id" is null;