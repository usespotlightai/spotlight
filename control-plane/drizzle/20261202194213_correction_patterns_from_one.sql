-- Custom SQL migration file, put your code below! ---- A correction classified into a pattern now names a list of patterns. One classified before names the single pattern it was put in.
UPDATE "correction"
SET
  "patterns" = jsonb_build_array(
    jsonb_build_object(
      'key', "correction"."pattern_key",
      'summary', "correction"."pattern_summary",
      'type', "correction"."pattern_type"::text
    )
  ),
  "version" = "correction"."version" + 1
WHERE "correction"."verdict" = 'pattern'
  AND "correction"."patterns" IS NULL;
