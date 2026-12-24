CREATE TABLE "repository_refusals" (
	"team_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"repositories" text[] DEFAULT '{}'::text[] NOT NULL,
	"changed_at" timestamp (3) with time zone,
	"version" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX "repository_refusals_workspace_idx" ON "repository_refusals" USING btree ("workspace_id");