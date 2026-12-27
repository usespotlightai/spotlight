ALTER TYPE "public"."notice_form" ADD VALUE 'asked';--> statement-breakpoint
ALTER TYPE "public"."notice_form" ADD VALUE 'name-agent';--> statement-breakpoint
DROP INDEX "chat_mark_finding_uidx";--> statement-breakpoint
ALTER TABLE "chat_mark" ADD COLUMN "agent_id" text;--> statement-breakpoint
ALTER TABLE "chat_mark" ADD COLUMN "via_team_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_mark_agent_finding_uidx" ON "chat_mark" USING btree ("workspace_id","kind","value","agent_id") WHERE "chat_mark"."finds" and "chat_mark"."agent_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_mark_finding_uidx" ON "chat_mark" USING btree ("workspace_id","kind","value") WHERE "chat_mark"."finds" and "chat_mark"."agent_id" is null;