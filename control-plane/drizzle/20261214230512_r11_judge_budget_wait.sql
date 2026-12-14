CREATE TYPE "public"."judge_budget_wait_kind" AS ENUM('proposal', 'judged-twice');--> statement-breakpoint
CREATE TABLE "judge_budget_wait" (
	"station_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"line_id" text NOT NULL,
	"kind" "judge_budget_wait_kind" NOT NULL,
	"estimate_amount" numeric(24, 12) NOT NULL,
	"committed_amount" numeric(24, 12) NOT NULL,
	"ceiling_amount" numeric(24, 12) NOT NULL,
	"currency" text NOT NULL,
	"sized" boolean NOT NULL,
	"recorded_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "judge_budget_wait_currency_code" CHECK ("judge_budget_wait"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE INDEX "judge_budget_wait_line_idx" ON "judge_budget_wait" USING btree ("line_id");--> statement-breakpoint
CREATE INDEX "judge_budget_wait_team_idx" ON "judge_budget_wait" USING btree ("team_id");