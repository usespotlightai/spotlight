ALTER TABLE "line" ADD COLUMN "default_agent" text;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "follower_for_line" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "led_from_outside" boolean;--> statement-breakpoint
ALTER TABLE "task_note" ADD COLUMN "from_outside" boolean;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_follower_for_line_when_it_follows" CHECK (not "task"."follower_for_line" or "task"."follower_agent_id" is not null);