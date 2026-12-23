CREATE TABLE "decision_set_pull_request" (
	"set_id" text NOT NULL,
	"url" text NOT NULL,
	"closed_at" timestamp (3) with time zone,
	"reopened_at" timestamp (3) with time zone,
	"merged" boolean NOT NULL,
	CONSTRAINT "decision_set_pull_request_set_id_url_pk" PRIMARY KEY("set_id","url")
);
--> statement-breakpoint
ALTER TABLE "decision" ADD COLUMN "recorded_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "decision" ADD COLUMN "withdrawn_with" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "decision_set_pull_request" ADD CONSTRAINT "decision_set_pull_request_set_id_decision_set_id_fk" FOREIGN KEY ("set_id") REFERENCES "public"."decision_set"("id") ON DELETE cascade ON UPDATE no action;