-- Custom SQL migration file, put your code below! --
-- Readings measured before this migration kept send-backs their team retracted since; each station with a retracted correction has its readings read again, as a retraction does from here on.
WITH "retracted" AS (
  SELECT DISTINCT ON ("station_id")
    gen_random_uuid() AS "event_id",
    "id", "workspace_id", "line_id", "station_id", "run_id"
  FROM "correction"
  WHERE "outside_cause" = 'retracted'
  ORDER BY "station_id", "retracted_at" DESC, "id"
),
"announced" AS (
  INSERT INTO "event_outbox" ("id", "kind", "payload")
  SELECT
    "event_id",
    'correction.retracted',
    jsonb_build_object(
      '$type', 'maintenance.CorrectionRetracted',
      'kind', 'correction.retracted',
      'correctionId', jsonb_build_object('$type', 'maintenance.CorrectionId', 'kind', 'correction', 'value', "id"),
      'workspaceId', jsonb_build_object('$type', 'shared-kernel.WorkspaceId', 'kind', 'workspace', 'value', "workspace_id"),
      'lineId', jsonb_build_object('$type', 'shared-kernel.LineId', 'kind', 'line', 'value', "line_id"),
      'stationId', jsonb_build_object('$type', 'shared-kernel.StationId', 'kind', 'station', 'value', "station_id"),
      'runId', jsonb_build_object('$type', 'shared-kernel.RunId', 'kind', 'run', 'value', "run_id"),
      'retracted', true
    )
  FROM "retracted"
  RETURNING "id"
)
INSERT INTO "event_delivery" ("event_id", "subscriber")
SELECT "id", 'maintenance.reread-calibrations-after-correction-retracted'
FROM "announced";
