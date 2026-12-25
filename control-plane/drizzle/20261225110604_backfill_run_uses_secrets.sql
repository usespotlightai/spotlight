-- A run now also says whether it uses secrets at all: egress injects them, or its sandbox gets their real values. Only runs that wait on the queue are read by it, and every other run says it again when it is stored. The spec keeps no empty list, but an earlier one may have, or a JSON null.
-- The step before this one locks the table until all migrations are done, so this one reads only the queued runs. It names each harness there is, which lets run_queue_idx (harness, state, …) find them on every version of Postgres. Only Postgres 18 and later can skip over the first column on its own.
WITH RECURSIVE "harnesses" AS (
  (SELECT "harness" FROM "run" ORDER BY "harness" LIMIT 1)
  UNION ALL
  SELECT (SELECT "run"."harness" FROM "run" WHERE "run"."harness" > "harnesses"."harness" ORDER BY "run"."harness" LIMIT 1)
  FROM "harnesses"
  WHERE "harnesses"."harness" IS NOT NULL
)
UPDATE "run" SET "uses_secrets" = true
WHERE "harness" = ANY (ARRAY(SELECT "harness" FROM "harnesses" WHERE "harness" IS NOT NULL))
  AND "state" = 'queued'
  AND (
    "injects_secrets"
    OR (jsonb_typeof("spec" -> 'sandboxEnv') = 'array' AND "spec" -> 'sandboxEnv' <> '[]'::jsonb)
  );
