CREATE TABLE "review_to_reread" (
	"correction_id" text PRIMARY KEY NOT NULL,
	"due_at" timestamp (3) with time zone
);
--> statement-breakpoint
ALTER TABLE "task_note" ADD COLUMN "notice" text;--> statement-breakpoint
ALTER TABLE "review_to_reread" ADD CONSTRAINT "review_to_reread_correction_id_correction_id_fk" FOREIGN KEY ("correction_id") REFERENCES "public"."correction"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- R11-P3-59: what Spotlight found under a station's note is kept as its own fact. A note written before kept it only at the end of its body, after the note's own words, as one or more of the notices Work writes.
UPDATE "task_note"
SET "notice" = substring("body" from '\n\n((?:\*\*This note says [^\n]*\*\*|\*\*Spotlight could not confirm this note’s checks from the run’s commands\.\*\*(?:\n- [^\n]*)+\nRun them again before relying on the note\.)(?:\n\n(?:\*\*This note says [^\n]*\*\*|\*\*Spotlight could not confirm this note’s checks from the run’s commands\.\*\*(?:\n- [^\n]*)+\nRun them again before relying on the note\.))*)$')
WHERE "voice" = 'station'
  AND "notice" IS NULL
  AND ("body" LIKE '%**Spotlight could not confirm this note’s checks%' OR "body" LIKE '%**This note says %');--> statement-breakpoint
-- An agent's review recorded with that notice in its text, which is about the reviewer's own commands, or classified as a mistake while the reviewer only told the agent how to check its work again, as in "rerun the tests without piping into tail", is read again in the reviewer's own words; one classified as a mistake is grouped again on them.
INSERT INTO "review_to_reread" ("correction_id")
SELECT "id"
FROM "correction"
WHERE "source" = 'agent-review'
  AND (
    "text" LIKE '%**Spotlight could not confirm this note’s checks%'
    OR "text" LIKE '%**This note says %'
    OR (
      "verdict" = 'pattern'
      AND "text" ~* '(without|no|not) pip|piping|flagged as unverified|unverified by Spotlight|into .?(tail|head|grep)'
    )
    -- The same instruction in other words, as in "rerun the tests unpiped" or "Spotlight could not confirm the earlier pass claims", where grouping named it a mistake.
    OR (
      "verdict" = 'pattern'
      AND "text" ~* 'unpiped|pipe|could not confirm'
      AND "patterns"::text ~* 'pip(e|ed|ing)|exit.code|without.(a.)?real.run|verification'
    )
  )
ON CONFLICT ("correction_id") DO NOTHING;
