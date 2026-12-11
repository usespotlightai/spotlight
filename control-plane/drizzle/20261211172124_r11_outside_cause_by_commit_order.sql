CREATE TABLE "cause_unread_correction" (
	"correction_id" text PRIMARY KEY NOT NULL,
	"found" "outside_cause",
	"due_at" timestamp (3) with time zone
);
--> statement-breakpoint
ALTER TABLE "cause_unread_correction" ADD CONSTRAINT "cause_unread_correction_correction_id_correction_id_fk" FOREIGN KEY ("correction_id") REFERENCES "public"."correction"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_pull_request" DROP COLUMN "clean_head";--> statement-breakpoint
INSERT INTO "cause_unread_correction" ("correction_id") SELECT "id" FROM "correction" WHERE "source" = 'agent-review' AND "outside_cause" IS NULL;