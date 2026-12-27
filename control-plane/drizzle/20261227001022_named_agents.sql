CREATE TABLE "agent" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"shape" text NOT NULL,
	"color" text NOT NULL,
	"prompt" text NOT NULL,
	"harness" text,
	"model" text,
	"effort" text,
	"repositories" text[],
	"tools" text[] NOT NULL,
	"task_lines" text[] NOT NULL,
	"task_filing" text NOT NULL,
	"max_open_tasks" integer NOT NULL,
	"monthly_ceiling" integer NOT NULL,
	"routines" jsonb NOT NULL,
	"paused" boolean NOT NULL,
	"managed_by" text NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "agent_known_values" CHECK ("agent"."shape" in ('flower', 'diamond', 'square', 'clover', 'star') and "agent"."color" in ('amber', 'red', 'blue', 'green', 'purple', 'pink', 'teal', 'orange', 'brown') and "agent"."task_filing" in ('automatic', 'propose') and "agent"."managed_by" in ('app', 'terraform')),
	CONSTRAINT "agent_model_on_harness" CHECK ("agent"."harness" is not null or ("agent"."model" is null and "agent"."effort" is null)),
	CONSTRAINT "agent_limits_positive" CHECK ("agent"."max_open_tasks" > 0 and "agent"."monthly_ceiling" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_team_key_idx" ON "agent" USING btree ("team_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_workspace_name_idx" ON "agent" USING btree ("workspace_id",lower("name"));