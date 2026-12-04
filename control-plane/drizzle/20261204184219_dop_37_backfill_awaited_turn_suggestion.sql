-- Custom SQL migration file, put your code below! --
-- Tasks that waited for a person with a suggestion before the suggestion was recorded (DOP-37) take it from the run's turn report.
UPDATE "task"
SET
  "awaited_turn_suggestion" = "run"."turn_report"->'handover'->>'suggest',
  "awaited_turn_suggestion_note" = coalesce("run"."turn_report"->'handover'->>'note', '')
FROM "run"
WHERE "task"."awaited_turn_attempt" IS NOT NULL
  AND "run"."id" = "task"."current_run_id"
  AND "run"."state" = 'suspended'
  AND "run"."attempt" = "task"."awaited_turn_attempt"
  AND lower(trim(coalesce("run"."turn_report"->'handover'->>'next', ''))) IN ('', 'review')
  AND trim(coalesce("run"."turn_report"->'handover'->>'suggest', '')) <> '';
