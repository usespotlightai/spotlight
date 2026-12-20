CREATE TABLE "gone_archive_holder" (
	"workspace_id" text NOT NULL,
	"working_copy_key" text NOT NULL,
	"gone_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gone_archive_holder_workspace_id_working_copy_key_pk" PRIMARY KEY("workspace_id","working_copy_key")
);
--> statement-breakpoint
-- R11-P3-115: the removal job finds archives with no holder by this table. Record the tasks and chats deleted before it.
INSERT INTO "gone_archive_holder" ("workspace_id", "working_copy_key") SELECT DISTINCT "workspace_id", "working_copy_key" FROM "working_copy_archive" WHERE ("working_copy_key" LIKE 'work/task-%' AND NOT EXISTS (SELECT 1 FROM "task" WHERE "task"."id" = substr("working_copy_archive"."working_copy_key", 11))) OR ("working_copy_key" LIKE 'work/chat-%' AND NOT EXISTS (SELECT 1 FROM "chat" WHERE "chat"."id" = substr("working_copy_archive"."working_copy_key", 11))) ON CONFLICT DO NOTHING;
