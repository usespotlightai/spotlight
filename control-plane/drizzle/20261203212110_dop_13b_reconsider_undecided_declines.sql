-- A failing-tool-call pattern's fix shows as fewer tool errors, which the observability guard no longer counts as hiding.
UPDATE "replay_search"
SET "aim" = "aim" || '{"countsToolErrors": true}'::jsonb
WHERE "aim" IS NOT NULL
  AND "aim"->>'code' LIKE '{"mode":"failing-tool-call"%';
--> statement-breakpoint
-- A decline from before an undecided gate (a) was told apart, which the reconsidering sweep restated as inconclusive while the guard still left its candidate to a person: back to not proven, so the sweep looks at it again.
UPDATE "replay_search"
SET "pick" = jsonb_set("pick", '{reason}', '"pattern-not-proven"')
WHERE "state" = 'finished'
  AND "objective" = 'pattern'
  AND "gate" IS NULL
  AND "aim"->>'proof' IS DISTINCT FROM 'canary'
  AND "pick"->>'outcome' = 'declined'
  AND "pick"->>'reason' = 'inconclusive';
