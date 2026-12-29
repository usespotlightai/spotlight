ALTER TABLE "routine" DROP CONSTRAINT "routine_known_values";--> statement-breakpoint
ALTER TABLE "wake_up" DROP CONSTRAINT "wake_up_known_values";--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "question" text;--> statement-breakpoint
ALTER TABLE "routine" ADD CONSTRAINT "routine_known_values" CHECK ("routine"."state" in ('active', 'paused', 'finished') and "routine"."author_kind" in ('agent', 'person', 'terraform') and "routine"."place_kind" in ('main', 'private', 'outside'));--> statement-breakpoint
ALTER TABLE "wake_up" ADD CONSTRAINT "wake_up_known_values" CHECK ("wake_up"."state" in ('waiting', 'admitted', 'started', 'ended', 'refused', 'cancelled', 'lapsed') and "wake_up"."place_kind" in ('main', 'thread', 'private', 'outside', 'question'));--> statement-breakpoint
ALTER TABLE "chat" ADD CONSTRAINT "chat_only_a_thread_is_for_a_question" CHECK ("chat"."question" is null or ("chat"."scope" = 'thread' and "chat"."started_from" is null));