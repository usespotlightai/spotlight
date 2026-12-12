-- Custom SQL migration file, put your code below! --
-- Reviews dismissed before this migration recorded only the dismissal on their pull request. Each dismissal of a review the pull request knows is announced now, as a dismissal is from here on, so the correction the review recorded is retracted by the same rule.
WITH "dismissal" AS (
  SELECT
    gen_random_uuid() AS "id",
    "p"."workspace_id",
    "p"."url",
    ("d"."review")::bigint AS "review_id"
  FROM "github_pull_request" "p"
  CROSS JOIN LATERAL jsonb_array_elements_text("p"."dismissed_reviews") AS "d"("review")
  WHERE EXISTS (
    SELECT 1
    FROM jsonb_array_elements("p"."reviews") AS "r"("review")
    WHERE "r"."review" ->> 'id' = "d"."review"
  )
),
"announced" AS (
  INSERT INTO "event_outbox" ("id", "kind", "payload")
  SELECT
    "id",
    'pull-request.review-dismissed',
    jsonb_build_object(
      '$type', 'github.PullRequestReviewDismissed',
      'kind', 'pull-request.review-dismissed',
      'workspaceId', jsonb_build_object('$type', 'shared-kernel.WorkspaceId', 'kind', 'workspace', 'value', "workspace_id"),
      'pullRequest', jsonb_build_object('$type', 'shared-kernel.PullRequestUrl', 'value', "url"),
      'reviewId', "review_id"
    )
  FROM "dismissal"
  RETURNING "id"
)
INSERT INTO "event_delivery" ("event_id", "subscriber")
SELECT "id", 'maintenance.retract-correction-of-dismissed-review'
FROM "announced";
