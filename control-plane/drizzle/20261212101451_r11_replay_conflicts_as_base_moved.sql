-- Each conflict Spotlight said before its conflicts named their cause (R11-P3-32) was read only after the base took work, or its cause is unknown, and an unknown cause is not the run's (#1366). Insights hears it again as caused by the base moving, at when it was said, so the work that came back for it no longer fails the run before.
WITH "said" AS (
  SELECT
    gen_random_uuid() AS "id",
    "o"."payload",
    "o"."recorded_at"
  FROM "event_outbox" AS "o"
  WHERE "o"."kind" = 'github.pull-request-conflicted.v1'
    AND NOT ("o"."payload" ? 'baseMoved')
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
