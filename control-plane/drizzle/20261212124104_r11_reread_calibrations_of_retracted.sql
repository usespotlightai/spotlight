-- Custom SQL migration file, put your code below! --
-- Readings measured before this migration kept send-backs their team retracted, or restored, since; each such station has its readings read again, as a retraction or a restore does from here on.
WITH "retracted" AS (
  SELECT DISTINCT ON ("station_id")
    gen_random_uuid() AS "event_id",
    "id", "workspace_id", "line_id", "station_id", "run_id",
    CASE WHEN "outside_cause" = 'retracted' THEN 'Retracted' ELSE 'Restored' END AS "event"
  FROM "correction"
  WHERE "retracted_at" IS NOT NULL OR "restored_at" IS NOT NULL
  ORDER BY "station_id", "id"
),
"announced" AS (
  INSERT INTO "event_outbox" ("id", "kind", "payload")
  SELECT
    "event_id",
    'correction.' || lower("event"),
    jsonb_build_object(
      '$type', 'maintenance.Correction' || "event",
      'kind', 'correction.' || lower("event"),
      'correctionId', jsonb_build_object('$type', 'maintenance.CorrectionId', 'kind', 'correction', 'value', "id"),
      'workspaceId', jsonb_build_object('$type', 'shared-kernel.WorkspaceId', 'kind', 'workspace', 'value', "workspace_id"),
      'lineId', jsonb_build_object('$type', 'shared-kernel.LineId', 'kind', 'line', 'value', "line_id"),
      'stationId', jsonb_build_object('$type', 'shared-kernel.StationId', 'kind', 'station', 'value', "station_id"),
      'runId', jsonb_build_object('$type', 'shared-kernel.RunId', 'kind', 'run', 'value', "run_id")
    )
  FROM "retracted"
  RETURNING "id"
)
INSERT INTO "event_delivery" ("event_id", "subscriber")
SELECT "id", 'maintenance.reread-calibrations-after-correction-retracted'
FROM "announced";
