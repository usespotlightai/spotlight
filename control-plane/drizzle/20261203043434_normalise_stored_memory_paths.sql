-- Custom SQL migration file, put your code below! --
-- Until R8-20 the runner stored memory paths as agents gave them. Rewrite the paths of memories and of proposals awaiting
-- a decision to where they are in the repository. Any path loses a leading [workspace/][repositories/]<owner>/<name> or
-- workspace/<name>, and everything up to a spliced <owner>/<name>; a path that is then empty named the whole repository
-- and is dropped. A path a run remembered before any runner checked paths (R8-20 merged 2026-12-03 02:41 UTC) also loses
-- a leading <name>, a <name> spliced in after the working directory (api/<name>/api/src) and a doubled leading folder
-- (api/api/test), unless that leaves nothing. A memory counts by its run's proposals, as it may be approved later. The
-- tolerant readings in MemoryPath and the runner cover the rest, including paths stored after the cut-off.
WITH "named" AS (
  SELECT
    "stored"."source",
    "stored"."id",
    "stored"."unchecked",
    "path"."value" AS "path",
    "path"."at",
    regexp_replace(split_part("stored"."repository", '/', 1), '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') AS "owner",
    regexp_replace(split_part("stored"."repository", '/', 2), '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') AS "name"
  FROM (
    SELECT
      'memory' AS "source",
      "id",
      "repository",
      "paths",
      "source" = 'run' AND (
        "approved_at" < '2026-12-03 02:41:59+00'
        OR EXISTS (
          SELECT 1 FROM "memory_proposal" AS "proposed"
          WHERE "proposed"."run_id" = "memory"."run_id" AND "proposed"."recorded_at" < '2026-12-03 02:41:59+00'
        )
      ) AS "unchecked"
    FROM "memory"
    UNION ALL
    SELECT 'proposal', "id", "repository", "paths", "source" = 'run' AND "recorded_at" < '2026-12-03 02:41:59+00'
    FROM "memory_proposal"
    WHERE "state" = 'proposed'
  ) AS "stored",
  jsonb_array_elements_text("stored"."paths") WITH ORDINALITY AS "path"("value", "at")
  WHERE "stored"."repository" LIKE '%/%'
),
"plain" AS (
  SELECT
    "named".*,
    regexp_replace(
      regexp_replace(
        "path",
        '^((workspace/)?(repositories/)?' || "owner" || '/' || "name" || '|workspace/' || "name" || ')(/|$)', '', 'i'),
      '^.*/' || "owner" || '/' || "name" || '(/|$)', '', 'i') AS "plain"
  FROM "named"
),
"read" AS (
  SELECT
    "source",
    "id",
    "at",
    CASE
      WHEN NOT "unchecked" THEN "plain"
      ELSE coalesce(
        nullif(
          regexp_replace(
            regexp_replace(
              regexp_replace("plain", '^' || "name" || '(/|$)', '', 'i'),
              '^(.+)/' || "name" || '/\1(/|$)', '\1\2'),
            '^(.+)/\1(/|$)', '\1\2'),
          ''),
        "plain")
    END AS "path"
  FROM "plain"
),
"first" AS (
  SELECT "source", "id", "path", min("at") AS "at" FROM "read" WHERE "path" <> '' GROUP BY "source", "id", "path"
),
"normalised" AS (
  SELECT
    "read"."source",
    "read"."id",
    coalesce(jsonb_agg("first"."path" ORDER BY "first"."at") FILTER (WHERE "first"."path" IS NOT NULL), '[]'::jsonb) AS "paths"
  FROM (SELECT DISTINCT "source", "id" FROM "read") AS "read"
  LEFT JOIN "first" ON "first"."source" = "read"."source" AND "first"."id" = "read"."id"
  GROUP BY "read"."source", "read"."id"
),
"memories" AS (
  UPDATE "memory"
  SET "paths" = "normalised"."paths", "version" = "memory"."version" + 1
  FROM "normalised"
  WHERE "normalised"."source" = 'memory' AND "normalised"."id" = "memory"."id" AND "normalised"."paths" <> "memory"."paths"
  RETURNING "memory"."id"
)
UPDATE "memory_proposal"
SET "paths" = "normalised"."paths"
FROM "normalised"
WHERE "normalised"."source" = 'proposal' AND "normalised"."id" = "memory_proposal"."id" AND "normalised"."paths" <> "memory_proposal"."paths";
