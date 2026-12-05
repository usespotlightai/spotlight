-- Custom SQL migration file, put your code below! --
-- A before/after verdict or harm watch that saw no run after the change was recorded as inconclusive; it is not exercised (DOP-51). Lessons already learned from it keep their evidence.
UPDATE "pattern"
SET "search_fix_verdict" = jsonb_set("search_fix_verdict", '{kind}', '"not-exercised"')
WHERE "search_fix_verdict"->>'kind' = 'inconclusive'
  AND ("search_fix_verdict"->'after'->>'runs')::int = 0;
