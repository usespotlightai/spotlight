-- Custom SQL migration file, put your code below! ---- Each example run of a usage finding now says when it began. An example stored before takes the start of its run, and an example whose run is gone is dropped.
UPDATE "pattern"
SET
  "finding" = jsonb_set(
    "pattern"."finding",
    '{examples}',
    coalesce(
      (
        SELECT jsonb_agg(
          "example"."value" || jsonb_build_object('beganAt', to_jsonb("run_fact"."began_at"))
          ORDER BY "example"."position"
        )
        FROM jsonb_array_elements("pattern"."finding" -> 'examples')
          WITH ORDINALITY AS "example"("value", "position")
        JOIN "run_fact" ON "run_fact"."run_id" = "example"."value" ->> 'runId'
      ),
      '[]'::jsonb
    )
  ),
  "version" = "pattern"."version" + 1
WHERE "pattern"."source"::text = 'usage'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements("pattern"."finding" -> 'examples') AS "example"("value")
    WHERE NOT ("example"."value" ? 'beganAt')
  );
