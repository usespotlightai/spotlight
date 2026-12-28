CREATE TABLE "run_session_total" (
	"run_id" text NOT NULL,
	"session" text NOT NULL,
	"amount" numeric(24, 12) NOT NULL,
	"currency" text NOT NULL,
	CONSTRAINT "run_session_total_run_id_session_pk" PRIMARY KEY("run_id","session"),
	CONSTRAINT "run_session_total_currency_code" CHECK ("run_session_total"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "run_session_total" ADD CONSTRAINT "run_session_total_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- Until now a run kept the running total of its session as its own cost. For each chat and task that still has a session, the last run in it keeps that total here, so that its next run does not count it again. An entry that is not base64 is passed over, and the bytes are searched as they are, so that no stored entry can fail the migration.
INSERT INTO "run_session_total" ("run_id", "session", "amount", "currency")
SELECT "last"."id", "holder"."session_id", "last"."harness_cost", "last"."harness_currency"
FROM (
	SELECT 'chat' AS "kind", "id", "session_id" FROM "chat" WHERE "session_id" <> ''
	UNION ALL
	SELECT 'task', "id", "session_id" FROM "task" WHERE "session_id" <> ''
) AS "holder"
CROSS JOIN LATERAL (
	SELECT "run"."id", "run_usage"."harness_cost", "run_usage"."harness_currency"
	FROM "run"
	JOIN "run_usage" ON "run_usage"."run_id" = "run"."id" AND "run_usage"."attempt" = "run"."attempt"
	WHERE "run"."requester_owner" = 'work' AND "run"."requester_kind" = "holder"."kind" AND "run"."requester_id" = "holder"."id"
		AND "run_usage"."harness_cost" IS NOT NULL AND "run_usage"."harness_currency" IS NOT NULL
		AND EXISTS (
			SELECT 1 FROM "run_journal_entry" AS "entry"
			WHERE "entry"."run_id" = "run"."id" AND "entry"."type" = 'harness.connected'
				AND CASE
					WHEN "entry"."data" ~ '^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$'
					THEN position(convert_to('"session":"' || "holder"."session_id" || '"', 'UTF8') IN decode("entry"."data", 'base64')) > 0
					ELSE false
				END
		)
	ORDER BY "run"."created_at" DESC
	LIMIT 1
) AS "last";
