ALTER TYPE "public"."chat_message_kind" ADD VALUE 'task-ended';--> statement-breakpoint
ALTER TABLE "chat_message" ADD COLUMN "task_ending" jsonb;--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_task_ended_names_an_ending" CHECK (("chat_message"."kind"::text = 'task-ended') = ("chat_message"."task_ending" is not null));