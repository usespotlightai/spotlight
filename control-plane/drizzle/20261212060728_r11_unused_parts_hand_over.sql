-- R11-P3-25: an ended search keeps the candidate it left to a person.
ALTER TABLE "pattern" ADD COLUMN "search_end_hand_over" jsonb;
--> statement-breakpoint
-- R11-P3-25: a pattern's aim names the skills and tools it proved unused, each with its part, in place of the skill names alone.
UPDATE "replay_search"
SET "aim" = ("aim" - 'unusedSkills') || jsonb_build_object(
  'unused',
  COALESCE(
    (SELECT jsonb_agg(jsonb_build_object('part', 'skill', 'name', "name"))
     FROM jsonb_array_elements_text("aim"->'unusedSkills') AS "name"),
    '[]'::jsonb
  )
)
WHERE "aim" ? 'unusedSkills';
--> statement-breakpoint
UPDATE "replay_check"
SET "aim" = ("aim" - 'unusedSkills') || jsonb_build_object(
  'unused',
  COALESCE(
    (SELECT jsonb_agg(jsonb_build_object('part', 'skill', 'name', "name"))
     FROM jsonb_array_elements_text("aim"->'unusedSkills') AS "name"),
    '[]'::jsonb
  )
)
WHERE "aim" ? 'unusedSkills';
