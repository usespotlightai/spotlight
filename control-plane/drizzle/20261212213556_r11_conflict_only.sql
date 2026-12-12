-- A new type rather than ADD VALUE, so the backfill below can use 'base-conflict' in the transaction that makes it.
ALTER TYPE "public"."pattern_concern" RENAME TO "pattern_concern_before_r11_p3_47";--> statement-breakpoint
CREATE TYPE "public"."pattern_concern" AS ENUM('change', 'pull-request', 'base-conflict');--> statement-breakpoint
ALTER TABLE "pattern" ALTER COLUMN "concerns" SET DATA TYPE "public"."pattern_concern" USING "concerns"::text::"public"."pattern_concern";--> statement-breakpoint
DROP TYPE "public"."pattern_concern_before_r11_p3_47";--> statement-breakpoint
ALTER TABLE "station_calibration" ADD COLUMN "conflict_only_runs" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- The grouper names a mistake that is only the branch conflicting with its base from now on (R11-P3-47). A pattern from corrections named before it did is about that when its summary names a conflict and a rebase, or a conflict with the base or main branch, as in "was not rebased onto its base and conflicts in CHANGELOG.md" or "is left conflicting with main". Conflict markers left in files stay a change.
UPDATE "pattern"
SET "concerns" = 'base-conflict'
WHERE "source" = 'corrections'
  AND "concerns" = 'change'
  AND "summary" ~* 'conflict'
  AND "summary" !~* 'conflict\s+markers?'
  AND (
    "summary" ~* 'rebas'
    OR "summary" ~* 'conflict\w*\s+with\s+(the\s+)?(main|base)\M'
  );--> statement-breakpoint
-- Each correction keeps its own copy of the patterns it names: those copies follow the pattern.
UPDATE "correction" "c"
SET "patterns" = (
  SELECT jsonb_agg(
    CASE
      WHEN "p"."id" IS NULL THEN "x"."each"
      ELSE "x"."each" || '{"concerns": "base-conflict"}'::jsonb
    END
    ORDER BY "x"."at"
  )
  FROM jsonb_array_elements("c"."patterns") WITH ORDINALITY AS "x"("each", "at")
  LEFT JOIN "pattern" "p"
    ON "p"."line_id" = "c"."line_id"
    AND "p"."source" = 'corrections'
    AND "p"."key" = "x"."each" ->> 'key'
    AND "p"."concerns" = 'base-conflict'
)
WHERE "c"."patterns" IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements("c"."patterns") AS "e"("each")
    JOIN "pattern" "p"
      ON "p"."line_id" = "c"."line_id"
      AND "p"."source" = 'corrections'
      AND "p"."key" = "e"."each" ->> 'key'
      AND "p"."concerns" = 'base-conflict'
  );
