ALTER TABLE "agent_spend" ADD COLUMN "stopped_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "paused_at" timestamp (3) with time zone;