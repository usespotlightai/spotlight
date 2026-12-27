CREATE TABLE "artifact" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"chat_id" text NOT NULL,
	"agent_id" text,
	"title" text NOT NULL,
	"reader_id" text,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "artifact_chat_title_uidx" UNIQUE("chat_id","title"),
	CONSTRAINT "artifact_workspace_id_uidx" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE "artifact_version" (
	"artifact_id" text NOT NULL,
	"number" integer NOT NULL,
	"file_id" text NOT NULL,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"run_id" text NOT NULL,
	"published_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "artifact_version_artifact_id_number_pk" PRIMARY KEY("artifact_id","number"),
	CONSTRAINT "artifact_version_file_uidx" UNIQUE("file_id")
);
--> statement-breakpoint
ALTER TABLE "attachment_claim" DROP CONSTRAINT "attachment_claim_one_holder";--> statement-breakpoint
ALTER TABLE "attachment_claim" ADD COLUMN "artifact_id" text;--> statement-breakpoint
ALTER TABLE "artifact_version" ADD CONSTRAINT "artifact_version_artifact_id_artifact_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifact"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artifact_agent_idx" ON "artifact" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "artifact_team_idx" ON "artifact" USING btree ("team_id");--> statement-breakpoint
ALTER TABLE "attachment_claim" ADD CONSTRAINT "attachment_claim_artifact_fk" FOREIGN KEY ("workspace_id","artifact_id") REFERENCES "public"."artifact"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachment_claim_artifact_idx" ON "attachment_claim" USING btree ("artifact_id");--> statement-breakpoint
ALTER TABLE "attachment_claim" ADD CONSTRAINT "attachment_claim_one_holder" CHECK (num_nonnulls("attachment_claim"."task_id", "attachment_claim"."chat_id", "attachment_claim"."artifact_id") = 1);