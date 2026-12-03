-- Custom SQL migration file, put your code below! --
-- The grouper names what a pattern's mistake is in from now on. A pattern from corrections named before it did is about a change, unless its summary names the pull request's title, description or labels right next to it, as in "the PR title" or "titles a pull request". Its corrections are attributed again, so a review of the whole pull request counts against the run that wrote that text.
UPDATE "pattern"
SET "concerns" = CASE
  WHEN "summary" ~* '(pull[- ]requests?|\mPRs?\M)(''s)?\s+(titles?|descriptions?|labels?)\M'
    OR "summary" ~* '\m(titles?|descriptions?|labels?)\M\s+(of\s+)?(a\s+|the\s+|its\s+)?(pull[- ]requests?|\mPRs?\M)'
  THEN 'pull-request'::"pattern_concern"
  ELSE 'change'::"pattern_concern"
END
WHERE "source" = 'corrections';
--> statement-breakpoint
INSERT INTO "unattributed_correction" ("correction_id")
SELECT DISTINCT "pattern_member"."correction_id"
FROM "pattern_member"
JOIN "pattern" ON "pattern"."id" = "pattern_member"."pattern_id"
JOIN "correction" ON "correction"."id" = "pattern_member"."correction_id"
WHERE "pattern"."concerns" = 'pull-request'
ON CONFLICT DO NOTHING;
