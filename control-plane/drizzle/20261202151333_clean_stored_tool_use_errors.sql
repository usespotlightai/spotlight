-- Custom SQL migration file, put your code below! ---- A failing-tool-call finding made before R6-19 quoted the harness's <tool_use_error> wrapper in its summary and its Error fact, and so in the title of the task filed from it and the headline of its notice. Only tasks maintenance filed and pattern notices are cleaned: a person's own title may quote the tag. Findings made now leave the wrapper out; this cleans the text stored before. The pattern's key and its examples' quoted output keep what the tool said.
UPDATE "pattern"
SET
  "summary" = btrim(regexp_replace("pattern"."summary", '</?tool_use_error(\s[^<>]*)?>', '', 'g')),
  "finding" = jsonb_set(
    "pattern"."finding",
    '{facts}',
    coalesce(
      (
        SELECT jsonb_agg(
          CASE
            WHEN "fact"."value" ->> 'value' ~ '</?tool_use_error(\s[^<>]*)?>'
              THEN jsonb_set(
                "fact"."value",
                '{value}',
                to_jsonb(btrim(regexp_replace("fact"."value" ->> 'value', '</?tool_use_error(\s[^<>]*)?>', '', 'g')))
              )
            ELSE "fact"."value"
          END
          ORDER BY "fact"."position"
        )
        FROM jsonb_array_elements("pattern"."finding" -> 'facts')
          WITH ORDINALITY AS "fact"("value", "position")
        -- A fact that held only the wrapper has nothing left to show; a finding gives each fact a value.
        WHERE regexp_replace("fact"."value" ->> 'value', '</?tool_use_error(\s[^<>]*)?>', '', 'g') ~ '\S'
      ),
      '[]'::jsonb
    )
  ),
  "version" = "pattern"."version" + 1
WHERE "pattern"."source"::text = 'usage'
  AND jsonb_typeof("pattern"."finding" -> 'facts') = 'array'
  AND (
    "pattern"."summary" ~ '</?tool_use_error(\s[^<>]*)?>'
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements("pattern"."finding" -> 'facts') AS "fact"("value")
      WHERE "fact"."value" ->> 'value' ~ '</?tool_use_error(\s[^<>]*)?>'
    )
  );
--> statement-breakpoint
UPDATE "task"
SET
  "title" = btrim(regexp_replace("task"."title", '</?tool_use_error(\s[^<>]*)?>', '', 'g')),
  "version" = "task"."version" + 1
WHERE "task"."opened_from" = 'spotlight:maintenance'
  AND "task"."title" ~ '</?tool_use_error(\s[^<>]*)?>';
--> statement-breakpoint
UPDATE "notice"
SET
  "headline" = btrim(regexp_replace("notice"."headline", '</?tool_use_error(\s[^<>]*)?>', '', 'g')),
  "version" = "notice"."version" + 1
WHERE "notice"."subject" LIKE 'pattern %'
  AND "notice"."headline" ~ '</?tool_use_error(\s[^<>]*)?>';
