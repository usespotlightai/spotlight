ALTER TYPE "public"."chat_message_kind" ADD VALUE 'look-skipped' BEFORE 'approval';--> statement-breakpoint
ALTER TABLE "chat_message" ADD COLUMN "skipped_look" jsonb;--> statement-breakpoint
ALTER TABLE "task_proposal" ADD COLUMN "dismissed_because" text;--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_look_skipped_names_its_tasks" CHECK (("chat_message"."kind"::text = 'look-skipped') = ("chat_message"."skipped_look" is not null));--> statement-breakpoint
ALTER TABLE "task_proposal" ADD CONSTRAINT "task_proposal_only_dismissed_has_a_reason" CHECK ("task_proposal"."dismissed_because" is null or "task_proposal"."state"::text = 'dismissed');