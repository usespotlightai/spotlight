DROP INDEX "agent_spend_stopped_idx";--> statement-breakpoint
ALTER TABLE "agent_spend" ADD COLUMN "resting" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_spend" ADD COLUMN "warned" integer[] DEFAULT '{}'::integer[] NOT NULL;--> statement-breakpoint
CREATE INDEX "agent_spend_held_idx" ON "agent_spend" USING btree ("month") WHERE "agent_spend"."stopped" or "agent_spend"."resting";