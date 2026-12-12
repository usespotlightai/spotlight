-- A conflict stored without a cause was read only after a base push, but its head may have conflicted as pushed. Insights hears it as base-moved only where #1366 read the send-back of the run before it as base-moved by commit order; an unknown cause stays the run's.
WITH "said" AS (
  SELECT
    gen_random_uuid() AS "id",
    "o"."payload",
    "o"."recorded_at"
  FROM "event_outbox" AS "o"
  JOIN "pull_request_record" AS "p"
    ON "p"."workspace_id" = "o"."payload" ->> 'workspaceId'
    AND "p"."pull_request" = "o"."payload" ->> 'pullRequest'
  WHERE "o"."kind" = 'github.pull-request-conflicted.v1'
    AND NOT ("o"."payload" ? 'baseMoved')
    AND EXISTS (
      SELECT 1
      FROM "correction" AS "k"
      JOIN "run_record" AS "r" ON "r"."run_id" = "k"."run_id"
      WHERE "k"."task_id" = "p"."owner_task_id"
        AND "k"."outside_cause" = 'base-moved'
        AND "r"."ended_at" < "o"."recorded_at"
        AND NOT EXISTS (
          SELECT 1
          FROM "run_record" AS "later"
          WHERE "later"."task_id" = "r"."task_id"
            AND "later"."station_id" = "r"."station_id"
            AND "later"."ended_at" > "r"."ended_at"
            AND "later"."ended_at" < "o"."recorded_at"
        )
    )
),
"announced" AS (
  INSERT INTO "event_outbox" ("id", "kind", "payload")
  SELECT
    "id",
    'github.pull-request-conflicted.v1',
    "payload" || jsonb_build_object(
      'baseMoved', true,
      'at', to_char("recorded_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
  FROM "said"
  RETURNING "id"
)
INSERT INTO "event_delivery" ("event_id", "subscriber")
SELECT "id", 'insights.record-base-moved-conflict'
FROM "announced";
