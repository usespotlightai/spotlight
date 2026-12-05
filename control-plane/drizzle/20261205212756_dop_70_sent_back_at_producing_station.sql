-- Custom SQL migration file, put your code below! --
-- A person's send-back was given to the run before it, usually the reviewing station's. It now goes to the last run, before it, of the station the work went back to (DOP-70).
WITH sent_to AS (
  -- A move with a reason: the station the person moved the task to.
  SELECT c."id", n."move" ->> 'to' AS "to"
  FROM "correction" c
  JOIN "task_note" n ON n."task_id" = c."task_id" AND n."position" = c."note_position"
  WHERE c."source" = 'sent-back' AND n."move" ->> 'by' = 'person'
  UNION ALL
  -- Words said at a station: the station a run they ordered there passed the task back to.
  (SELECT DISTINCT ON (c."id") c."id", pass."move" ->> 'to'
  FROM "correction" c
  JOIN "task_note" n ON n."task_id" = c."task_id" AND n."position" = c."note_position"
  JOIN "work_station" here ON here."station_id" = n."station_id"
  JOIN "dispatch" d ON d."task_id" = c."task_id" AND d."kind" = 'task' AND d."enqueued"
    AND d."station_id" = n."station_id" AND d."ordered_at" >= n."at"
  JOIN "task_note" pass ON pass."task_id" = c."task_id" AND pass."run_id" = d."id"
    AND pass."kind" = 'passed' AND pass."voice" = 'station'
  JOIN "work_station" there ON there."station_id" = pass."move" ->> 'to'
    AND there."line_id" = here."line_id" AND there."position" < here."position"
  WHERE c."source" IN ('sent-back', 'message') AND c."key" = 'note:' || n."position"
    AND c."station_id" = n."station_id"
    AND n."voice" = 'person' AND n."form" = 'words'
    AND NOT EXISTS (
      SELECT 1 FROM "task_note" later
      WHERE later."task_id" = c."task_id" AND later."position" > n."position" AND later."at" <= d."ordered_at"
    )
  ORDER BY c."id", d."ordered_at")
),
moved AS (
  SELECT c."id", c."station_id" AS "was_at", run."id" AS "run_id", run."station_id"
  FROM "correction" c
  JOIN sent_to s ON s."id" = c."id"
  CROSS JOIN LATERAL (
    SELECT d."id", d."station_id"
    FROM "dispatch" d
    WHERE d."task_id" = c."task_id" AND d."kind" = 'task' AND d."enqueued"
      AND d."station_id" = s."to" AND d."ordered_at" < c."at"
    ORDER BY d."ordered_at" DESC
    LIMIT 1
  ) run
  WHERE c."run_id" <> run."id"
),
attributed AS (
  UPDATE "correction" c
  SET "run_id" = m."run_id", "station_id" = m."station_id", "version" = c."version" + 1
  FROM moved m
  WHERE c."id" = m."id"
  RETURNING c."id"
),
-- Spotlight moves their pattern members after them, as it does for review feedback.
queued AS (
  INSERT INTO "unattributed_correction" ("correction_id")
  SELECT "id" FROM attributed
  ON CONFLICT DO NOTHING
)
-- Readings of these stations counted the corrections where they were; they are read again from the set's replays.
DELETE FROM "station_calibration"
WHERE "station_id" IN (SELECT "was_at" FROM moved UNION SELECT "station_id" FROM moved);
