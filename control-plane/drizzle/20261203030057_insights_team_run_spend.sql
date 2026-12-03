CREATE TABLE "team_run_spend" (
	"run_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"source" text NOT NULL,
	"attempt" integer NOT NULL,
	"harness_cost" numeric(24, 12),
	"harness_currency" text,
	"metered_calls" integer DEFAULT 0 NOT NULL,
	"metered_cost" numeric(24, 12),
	"metered_currency" text,
	"spent_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "team_run_spend_harness_currency_code" CHECK ("team_run_spend"."harness_currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "team_run_spend_metered_currency_code" CHECK ("team_run_spend"."metered_currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "team_run_spend_metered_cost_paired" CHECK (("team_run_spend"."metered_cost" is null) = ("team_run_spend"."metered_currency" is null))
);
--> statement-breakpoint
CREATE INDEX "team_run_spend_team_idx" ON "team_run_spend" USING btree ("workspace_id","team_id","spent_at");--> statement-breakpoint
-- What the runs Spotlight ran for teams cost before this ledger kept it: each run's latest known usage, as its usage event would have said, skipping the work context's runs (counted from run facts and chats) and deleted teams.
INSERT INTO "team_run_spend" ("run_id", "workspace_id", "team_id", "source", "attempt", "harness_cost", "harness_currency", "metered_calls", "metered_cost", "metered_currency", "spent_at")
SELECT
  "run"."id",
  "run"."workspace_id",
  "run"."team_id",
  CASE WHEN "assist_session"."purpose" IS NOT NULL THEN 'assist.' || "assist_session"."purpose" ELSE "run"."requester_owner" || '.' || "run"."requester_kind" END,
  "usage"."attempt",
  "usage"."harness_cost",
  "usage"."harness_currency",
  ("usage"."metered" ->> 'calls')::int,
  CASE WHEN "usage"."metered_priced" THEN ("usage"."metered" -> 'costs' -> 0 ->> 'amount')::numeric END,
  CASE WHEN "usage"."metered_priced" THEN "usage"."metered" -> 'costs' -> 0 ->> 'currency' END,
  "usage"."recorded_at"
FROM "run"
JOIN LATERAL (
  SELECT
    "run_usage".*,
    ("run_usage"."metered" ->> 'calls')::int > 0
      AND coalesce(("run_usage"."metered" ->> 'unpriced')::int, 0) = 0
      AND jsonb_array_length("run_usage"."metered" -> 'costs') = 1 AS "metered_priced"
  FROM "run_usage"
  WHERE "run_usage"."run_id" = "run"."id" AND "run_usage"."unknown_because" IS NULL
  ORDER BY "run_usage"."attempt" DESC
  LIMIT 1
) AS "usage" ON true
LEFT JOIN "assist_session" ON "assist_session"."run_id" = "run"."id" AND "run"."requester_owner" = 'assist'
WHERE "run"."team_id" IS NOT NULL
  AND "run"."requester_owner" <> 'work'
  AND NOT EXISTS (SELECT 1 FROM "deleted_workspace" WHERE "deleted_workspace"."workspace_id" = "run"."workspace_id")
  AND NOT EXISTS (SELECT 1 FROM "deleted_team" WHERE "deleted_team"."workspace_id" = "run"."workspace_id" AND "deleted_team"."team_id" = "run"."team_id")
ON CONFLICT ("run_id") DO NOTHING;
