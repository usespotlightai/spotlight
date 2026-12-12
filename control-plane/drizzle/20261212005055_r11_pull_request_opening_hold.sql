CREATE TABLE "pull_request_opening_hold" (
	"task_id" text NOT NULL,
	"repository" text NOT NULL,
	"run_id" text NOT NULL,
	"station_id" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"until" timestamp (3) with time zone NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pull_request_opening_hold_task_id_repository_pk" PRIMARY KEY("task_id","repository")
);
--> statement-breakpoint
ALTER TABLE "pull_request_opening_hold" ADD CONSTRAINT "pull_request_opening_hold_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pull_request_opening_hold_until_idx" ON "pull_request_opening_hold" USING btree ("until");