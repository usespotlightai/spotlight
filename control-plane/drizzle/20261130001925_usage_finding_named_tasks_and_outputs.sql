-- Custom SQL migration file, put your code below! ---- A usage finding now names the tasks it saw and the output each example run quoted, and a pattern that settles over a time window counts the tasks of its runs since the fix. A finding stored before names no task and quotes no output. A hand-off bounce that was already settling starts its count again from no runs and no tasks: its next sweep counts both.
UPDATE "pattern"
SET
  "finding" = "pattern"."finding"
    || jsonb_build_object(
      'namedTasks', coalesce("pattern"."finding" -> 'namedTasks', '[]'::jsonb),
      'examples', coalesce(
        (
          SELECT jsonb_agg(
            jsonb_build_object('output', null) || "example"."value"
            ORDER BY "example"."position"
          )
          FROM jsonb_array_elements("pattern"."finding" -> 'examples')
            WITH ORDINALITY AS "example"("value", "position")
        ),
        '[]'::jsonb
      )
    ),
  "version" = "pattern"."version" + 1
WHERE "pattern"."finding" IS NOT NULL
  AND (
    NOT ("pattern"."finding" ? 'namedTasks')
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements("pattern"."finding" -> 'examples') AS "example"("value")
      WHERE NOT ("example"."value" ? 'output')
    )
  );--> statement-breakpoint
UPDATE "pattern"
SET
  "settling_runs" = 0,
  "settling_tasks" = 0,
  "version" = "pattern"."version" + 1
WHERE "pattern"."detector"::text = 'hand-off-bounce'
  AND "pattern"."settling_runs" IS NOT NULL
  AND "pattern"."settling_tasks" IS NULL;
