ALTER TABLE "chat_message" ADD COLUMN "from_outside" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_only_a_task_tells_from_outside" CHECK (not "chat_message"."from_outside" or "chat_message"."kind"::text = 'happened');--> statement-breakpoint
-- Nobody kept who wrote what waits now, so it counts as text from outside.
UPDATE "chat_message" SET "from_outside" = true WHERE "kind"::text = 'happened' AND "acknowledged_at" IS NULL;
