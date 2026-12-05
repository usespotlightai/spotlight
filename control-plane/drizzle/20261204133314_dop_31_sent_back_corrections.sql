-- Custom SQL migration file, put your code below! --
-- A person's send-back gave its reason in the move note, which was never recorded as a correction. Records those of the last 30 days, each on the agent run before it.
-- Whether a move sent the task back is read from the actions insights keeps, as it was decided then.
WITH sent_back AS (
  SELECT DISTINCT n."task_id", n."position", n."at", n."move" ->> 'who' AS "who", btrim(n."move" ->> 'why') AS "why"
  FROM "task_note" n
  JOIN "task_action" a ON a."task_id" = n."task_id"
  CROSS JOIN LATERAL jsonb_array_elements(a."actions") act
  WHERE n."move" ->> 'by' = 'person'
    AND btrim(coalesce(n."move" ->> 'why', '')) <> ''
    AND n."at" > now() - interval '30 days'
    AND act ->> 'kind' = 'sent-back'
    AND act ->> 'by' = n."move" ->> 'who'
    AND (act ->> 'at')::timestamptz = n."at"
),
recorded AS (
  INSERT INTO "correction" ("id", "workspace_id", "team_id", "line_id", "station_id", "task_id", "run_id", "source", "key", "text", "note_position", "author_id", "at")
  SELECT gen_random_uuid()::text, t."workspace_id", here."team_id", run."line_id", run."station_id", s."task_id", run."id", 'sent-back', 'note:' || s."position",
    CASE WHEN length(s."why") > 4000 THEN left(s."why", 4000) || ' …' ELSE s."why" END,
    s."position", s."who", s."at"
  FROM sent_back s
  JOIN "task" t ON t."id" = s."task_id"
  JOIN "work_station" here ON here."station_id" = t."station_id"
  JOIN "workspace_member" m ON m."workspace_id" = t."workspace_id" AND m."user_id" = s."who"
  CROSS JOIN LATERAL (
    SELECT d."id", ws."line_id", ws."station_id"
    FROM "dispatch" d
    JOIN "work_station" ws ON ws."station_id" = d."station_id"
    WHERE d."task_id" = s."task_id" AND d."kind" = 'task' AND d."enqueued" AND d."ordered_at" < s."at"
    ORDER BY d."ordered_at" DESC
    LIMIT 1
  ) run
  ON CONFLICT ("task_id", "key") DO NOTHING
  RETURNING "task_id"
)
UPDATE "task_grouping"
SET "round" = "round" + 1, "pending" = true, "job_attempts" = 0, "job_due_at" = NULL, "waiting_since" = NULL, "version" = "version" + 1
WHERE NOT "pending" AND "task_id" IN (SELECT "task_id" FROM recorded);
