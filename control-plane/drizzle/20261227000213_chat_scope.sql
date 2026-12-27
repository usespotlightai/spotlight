CREATE TYPE "public"."chat_scope" AS ENUM('private', 'main', 'thread');--> statement-breakpoint
ALTER TYPE "public"."chat_message_kind" ADD VALUE 'greeting';--> statement-breakpoint
CREATE TABLE "chat_reading" (
	"chat_id" text NOT NULL,
	"person_id" text NOT NULL,
	"read_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "chat_reading_chat_id_person_id_pk" PRIMARY KEY("chat_id","person_id")
);
--> statement-breakpoint
ALTER TABLE "chat" ALTER COLUMN "started_by_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "chat" ALTER COLUMN "harness" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "scope" "chat_scope" DEFAULT 'private' NOT NULL;--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "agent_id" text;--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN "last_words_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "chat_reading" ADD CONSTRAINT "chat_reading_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_agent_main_uidx" ON "chat" USING btree ("agent_id") WHERE "chat"."scope" = 'main';--> statement-breakpoint
CREATE INDEX "chat_agent_idx" ON "chat" USING btree ("agent_id");--> statement-breakpoint
ALTER TABLE "chat" ADD CONSTRAINT "chat_private_is_somebodys" CHECK ("chat"."scope" <> 'private' or "chat"."started_by_id" is not null);--> statement-breakpoint
ALTER TABLE "chat" ADD CONSTRAINT "chat_shared_names_an_agent" CHECK ("chat"."scope" = 'private' or "chat"."agent_id" is not null);