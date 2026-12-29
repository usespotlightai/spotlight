ALTER TABLE "routine" DROP CONSTRAINT "routine_known_values";--> statement-breakpoint
ALTER TABLE "wake_up" DROP CONSTRAINT "wake_up_known_values";--> statement-breakpoint
ALTER TABLE "agent_spend" ADD COLUMN "held_since" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "paused_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "routine" ADD CONSTRAINT "routine_known_values" CHECK ("routine"."state" in ('active', 'paused', 'finished') and "routine"."author_kind" in ('agent', 'person', 'terraform') and "routine"."place_kind" in ('main', 'thread', 'private', 'outside'));--> statement-breakpoint
ALTER TABLE "wake_up" ADD CONSTRAINT "wake_up_known_values" CHECK ("wake_up"."state" in ('waiting', 'admitted', 'started', 'ended', 'refused', 'cancelled', 'lapsed') and "wake_up"."place_kind" in ('main', 'thread', 'private', 'outside'));