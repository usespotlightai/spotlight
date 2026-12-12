-- A failing call that Spotlight's own tools replace is about the station config (R11-P3-22): retype the unrouted patterns of one, as detection would.
WITH "call" AS (
  SELECT
    "id",
    ("finding" ->> 'subject')::jsonb ->> 0 AS "tool",
    ("finding" ->> 'subject')::jsonb ->> 1 AS "command",
    ("finding" ->> 'subject')::jsonb ->> 2 AS "error"
  FROM "pattern"
  WHERE "source" = 'usage'
    AND "detector" = 'failing-tool-call'
    AND "type" = 'codebase'
    AND "route_kind" IS NULL
    AND "search_claimed_at" IS NULL
    AND "search_ended_at" IS NULL
    AND "fix_reverted_at" IS NULL
    AND "search_fix_pull_request" IS NULL
    AND "finding" ->> 'subject' LIKE '[%'
)
UPDATE "pattern"
SET "type" = 'station', "version" = "pattern"."version" + 1
FROM "call"
WHERE "pattern"."id" = "call"."id"
  AND "call"."tool" = 'Bash'
  AND (
    (
      "call"."command" ~ '^gh pr (create|edit)\M'
      AND "call"."error" ~* '\mgh auth login\M|\mnot logged in(to)?\M|\mGH_TOKEN\M|\mauthentication required\M|\mResource not accessible by integration\M|\mmust have (push|write|admin) access\M'
    )
    OR (
      "call"."command" ~ '^gh\M'
      AND "call"."error" ~* '\mgh auth login\M|\mnot logged in(to)?\M|\mGH_TOKEN\M|\mauthentication required\M'
    )
  );
