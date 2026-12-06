CREATE TABLE "replay_judge_spend" (
	"workspace_id" text NOT NULL,
	"purpose" text NOT NULL,
	"key" text NOT NULL,
	"replay_id" text NOT NULL,
	"line_id" text NOT NULL,
	"station_id" text NOT NULL,
	"amount" numeric(24, 12) NOT NULL,
	"currency" text NOT NULL,
	"spent_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "replay_judge_spend_workspace_id_purpose_key_pk" PRIMARY KEY("workspace_id","purpose","key"),
	CONSTRAINT "replay_judge_spend_currency_code" CHECK ("replay_judge_spend"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "replay_judge_spend" ADD CONSTRAINT "replay_judge_spend_replay_id_replay_id_fk" FOREIGN KEY ("replay_id") REFERENCES "public"."replay"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "replay_judge_spend_line_idx" ON "replay_judge_spend" USING btree ("line_id","spent_at");--> statement-breakpoint
CREATE INDEX "replay_judge_spend_replay_idx" ON "replay_judge_spend" USING btree ("replay_id");