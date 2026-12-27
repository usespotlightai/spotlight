DROP INDEX "task_follower_agent_idx";--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "agent_on_its_own" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "task_follower_agent_idx" ON "task" USING btree ("follower_agent_id","created_at") WHERE "task"."follower_agent_id" is not null;