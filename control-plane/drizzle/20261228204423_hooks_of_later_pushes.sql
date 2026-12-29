CREATE TABLE "pull_request_being_opened" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"repository" text NOT NULL,
	"branch" text NOT NULL,
	"since" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_answer" (
	"run_id" text NOT NULL,
	"repository" text NOT NULL,
	"ref" text NOT NULL,
	"from_commit" text NOT NULL,
	"to_commit" text NOT NULL,
	"task_id" text NOT NULL,
	"denial" text,
	"hooks" text NOT NULL,
	"once" boolean NOT NULL,
	"at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "push_answer_run_id_repository_ref_from_commit_to_commit_pk" PRIMARY KEY("run_id","repository","ref","from_commit","to_commit")
);
--> statement-breakpoint
ALTER TABLE "push_answer" ADD CONSTRAINT "push_answer_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pull_request_being_opened_branch_idx" ON "pull_request_being_opened" USING btree ("workspace_id","repository","branch");--> statement-breakpoint
CREATE INDEX "pull_request_being_opened_since_idx" ON "pull_request_being_opened" USING btree ("since");--> statement-breakpoint
CREATE INDEX "push_answer_task_idx" ON "push_answer" USING btree ("task_id","at");