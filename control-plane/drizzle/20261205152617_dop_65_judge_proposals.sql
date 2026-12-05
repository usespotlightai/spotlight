CREATE TYPE "public"."judge_proposal_decline" AS ENUM('no-better', 'unjudged', 'kept');--> statement-breakpoint
CREATE TYPE "public"."judge_proposal_stage" AS ENUM('proving', 'proposed', 'declined');--> statement-breakpoint
CREATE TABLE "judge_proposal" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"line_id" text NOT NULL,
	"station_id" text NOT NULL,
	"station_key" text NOT NULL,
	"set_id" text NOT NULL,
	"replay_id" text NOT NULL,
	"seed_candidate_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"rubric_version" text,
	"evidence" text NOT NULL,
	"claims" jsonb NOT NULL,
	"pass_threshold" double precision NOT NULL,
	"added" jsonb NOT NULL,
	"removed" jsonb NOT NULL,
	"kept" jsonb NOT NULL,
	"marks" jsonb NOT NULL,
	"estimate_amount" numeric(24, 12) NOT NULL,
	"estimate_currency" text NOT NULL,
	"stage" "judge_proposal_stage" NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb,
	"declined" "judge_proposal_decline",
	"pull_request_id" text,
	"created_at" timestamp (3) with time zone NOT NULL,
	"concluded_at" timestamp (3) with time zone,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "judge_proposal_estimate_currency_code" CHECK ("judge_proposal"."estimate_currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "judge_proposal_spend" (
	"workspace_id" text NOT NULL,
	"purpose" text NOT NULL,
	"key" text NOT NULL,
	"proposal_id" text NOT NULL,
	"amount" numeric(24, 12) NOT NULL,
	"currency" text NOT NULL,
	"spent_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "judge_proposal_spend_workspace_id_purpose_key_pk" PRIMARY KEY("workspace_id","purpose","key"),
	CONSTRAINT "judge_proposal_spend_currency_code" CHECK ("judge_proposal_spend"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "config_pull_request" ALTER COLUMN "search_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "config_pull_request" ALTER COLUMN "candidate_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "config_pull_request" ADD COLUMN "judge_proposal_id" text;--> statement-breakpoint
ALTER TABLE "judge_proposal_spend" ADD CONSTRAINT "judge_proposal_spend_proposal_id_judge_proposal_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."judge_proposal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "judge_proposal_evidence_idx" ON "judge_proposal" USING btree ("station_id","evidence");--> statement-breakpoint
CREATE UNIQUE INDEX "judge_proposal_proving_idx" ON "judge_proposal" USING btree ("station_id") WHERE "judge_proposal"."stage" = 'proving';--> statement-breakpoint
CREATE INDEX "judge_proposal_line_idx" ON "judge_proposal" USING btree ("line_id","created_at");--> statement-breakpoint
CREATE INDEX "judge_proposal_team_idx" ON "judge_proposal" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "judge_proposal_spend_proposal_idx" ON "judge_proposal_spend" USING btree ("proposal_id");--> statement-breakpoint
CREATE UNIQUE INDEX "config_pull_request_judge_proposal_idx" ON "config_pull_request" USING btree ("judge_proposal_id");--> statement-breakpoint
ALTER TABLE "config_pull_request" ADD CONSTRAINT "config_pull_request_origin" CHECK (("config_pull_request"."search_id" is not null and "config_pull_request"."candidate_id" is not null and "config_pull_request"."judge_proposal_id" is null) or ("config_pull_request"."search_id" is null and "config_pull_request"."candidate_id" is null and "config_pull_request"."judge_proposal_id" is not null));