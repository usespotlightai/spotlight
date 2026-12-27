ALTER TYPE "public"."notice_form" ADD VALUE 'asked';--> statement-breakpoint
ALTER TYPE "public"."notice_form" ADD VALUE 'name-agent';--> statement-breakpoint
ALTER TYPE "public"."voice" ADD VALUE 'agent';--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "follower_agent_id" text;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "follower_agent_name" text;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "agent_answers_until" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "task_note" ADD COLUMN "agent_id" text;--> statement-breakpoint
ALTER TABLE "task_note" ADD COLUMN "agent_name" text;--> statement-breakpoint
CREATE INDEX "task_agent_answers_until_idx" ON "task" USING btree ("agent_answers_until") WHERE "task"."agent_answers_until" is not null;--> statement-breakpoint
CREATE INDEX "task_follower_agent_idx" ON "task" USING btree ("follower_agent_id") WHERE "task"."follower_agent_id" is not null;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_follower_has_a_name" CHECK (("task"."follower_agent_id" is null) = ("task"."follower_agent_name" is null));--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_agent_answers_when_it_follows" CHECK ("task"."agent_answers_until" is null or "task"."follower_agent_id" is not null);