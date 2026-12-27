CREATE TYPE "public"."chat_renewal_reason" AS ENUM('size', 'quiet', 'harness');--> statement-breakpoint
CREATE TYPE "public"."chat_run_purpose" AS ENUM('answering', 'waking', 'summarizing');--> statement-breakpoint
ALTER TYPE "public"."chat_message_kind" ADD VALUE 'noted';--> statement-breakpoint
ALTER TYPE "public"."chat_message_kind" ADD VALUE 'wake-up';--> statement-breakpoint
ALTER TYPE "public"."chat_message_kind" ADD VALUE 'renewed';--> statement-breakpoint
CREATE TABLE "chat_reply" (
	"run_id" text PRIMARY KEY NOT NULL,
	"chat_id" text NOT NULL,
	"body" text NOT NULL,
	"at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "current_run_purpose" "chat_run_purpose";--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "renewing_for" "chat_renewal_reason";--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "session_tokens" integer;--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "session_window" integer;--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "last_run_ended_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "chat_message" ADD COLUMN "wake_up" jsonb;--> statement-breakpoint
ALTER TABLE "chat_message" ADD COLUMN "renewal" jsonb;--> statement-breakpoint
ALTER TABLE "chat_message" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "chat_reply" ADD CONSTRAINT "chat_reply_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_reply_chat_idx" ON "chat_reply" USING btree ("chat_id","at");--> statement-breakpoint
CREATE INDEX "chat_large_session_idx" ON "chat" USING btree ("last_run_ended_at") WHERE "chat"."agent_id" is not null and "chat"."session_id" is not null and "chat"."current_run_id" is null;--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_wake_up_names_a_cause" CHECK (("chat_message"."kind"::text = 'wake-up') = ("chat_message"."wake_up" is not null));--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_renewed_has_a_summary" CHECK (("chat_message"."kind"::text = 'renewed') = ("chat_message"."renewal" is not null));