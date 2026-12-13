ALTER TABLE "station_calibration" ADD COLUMN "unattributed_runs" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- A move the line made for a happening names that happening from now on (R11-P3-49). Older moves kept only its summary: name the happening of each GitHub summary they kept.
UPDATE "task_note" "n"
SET "move" = "n"."move" || jsonb_build_object('happening', "k"."happening")
FROM (
  VALUES
    ('A pull request was opened for review.', 'github.pull_request.opened'),
    ('Somebody mentioned Spotlight on the pull request.', 'github.pull_request.mentioned'),
    ('Somebody labelled the pull request for Spotlight.', 'github.pull_request.labelled'),
    ('The pull request was merged.', 'github.pull_request.merged'),
    ('The pull request was commented on.', 'github.pull_request.commented'),
    ('Changes were requested on the pull request.', 'github.pull_request.changes-requested'),
    ('The checks failed on the pull request.', 'github.checks.failed'),
    ('The pull request was closed without being merged.', 'github.pull_request.closed-unmerged'),
    ('The pull request conflicts with its base branch.', 'github.pull_request.conflicted')
) AS "k"("summary", "happening")
WHERE "n"."move" ->> 'by' = 'line'
  AND "n"."source" = 'github'
  AND "n"."move" ->> 'why' = "k"."summary"
  AND NOT ("n"."move" ? 'happening');
