ALTER TYPE "public"."chat_message_kind" ADD VALUE 'approval';--> statement-breakpoint
ALTER TYPE "public"."chat_message_kind" ADD VALUE 'decided';--> statement-breakpoint
ALTER TABLE "chat_message" ADD COLUMN "approval" jsonb;--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_approval_has_its_request" CHECK (("chat_message"."kind"::text = 'approval') = ("chat_message"."approval" is not null));