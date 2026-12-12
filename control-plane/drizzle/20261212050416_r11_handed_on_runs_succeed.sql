-- A run that handed its work on succeeded at its station (R11-P3-24): the cost measure of a change outcome is per successful run.
UPDATE "config_change_outcome"
SET "measures" = replace(
    replace("measures"::text, '"cost-per-accepted-run"', '"cost-per-successful-run"'),
    '"no-accepted-run"',
    '"no-successful-run"'
  )::jsonb,
  "version" = "version" + 1
WHERE "measures"::text LIKE '%accepted-run%';
--> statement-breakpoint
-- Outside its lifecycle, once: a closed or superseded outcome whose window now takes a run that handed on is measured again.
-- Due a while after the deploy, so the code still running until it ends does not measure them by its older rule first.
UPDATE "config_change_outcome"
SET "closed_at" = NULL,
  "closed_as" = NULL,
  "measures" = NULL,
  "baseline" = NULL,
  "remeasure_at" = now() + interval '30 minutes',
  "version" = "version" + 1
WHERE "closed_at" IS NOT NULL
  AND 'moved-on' IN (
    (
      SELECT "resolution"
      FROM "run_fact"
      WHERE "run_fact"."station_id" = "config_change_outcome"."station_id"
        AND "run_fact"."resolution" IN ('accepted', 'sent-back', 'moved-on')
        AND "run_fact"."began_at" < "config_change_outcome"."took_effect_at"
      ORDER BY "run_fact"."began_at" DESC
      LIMIT 30
    )
    UNION ALL
    (
      SELECT "resolution"
      FROM "run_fact"
      WHERE "run_fact"."station_id" = "config_change_outcome"."station_id"
        AND "run_fact"."resolution" IN ('accepted', 'sent-back', 'moved-on')
        AND "run_fact"."began_at" >= "config_change_outcome"."took_effect_at"
        AND "run_fact"."began_at" < "config_change_outcome"."closed_at"
      ORDER BY "run_fact"."began_at"
      LIMIT 10
    )
  );
