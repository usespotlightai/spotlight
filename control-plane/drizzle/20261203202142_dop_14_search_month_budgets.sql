CREATE TABLE "search_judge_spend" (
	"workspace_id" text NOT NULL,
	"purpose" text NOT NULL,
	"key" text NOT NULL,
	"search_id" text NOT NULL,
	"amount" numeric(24, 12) NOT NULL,
	"currency" text NOT NULL,
	"spent_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "search_judge_spend_workspace_id_purpose_key_pk" PRIMARY KEY("workspace_id","purpose","key"),
	CONSTRAINT "search_judge_spend_currency_code" CHECK ("search_judge_spend"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "line_search_budget" ADD COLUMN "warned" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "search_judge_spend" ADD CONSTRAINT "search_judge_spend_search_id_replay_search_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."replay_search"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "search_judge_spend_search_idx" ON "search_judge_spend" USING btree ("search_id");--> statement-breakpoint
CREATE INDEX "canary_line_started_idx" ON "canary" USING btree ("line_id","started_at");