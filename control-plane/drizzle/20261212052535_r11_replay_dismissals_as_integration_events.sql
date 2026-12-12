-- Custom SQL migration file, put your code below! --
-- 20261212031929 stored its replays as the domain event, which no subscriber hears: they go, and each stored dismissal is replayed as the integration event its subscriber hears.
DELETE FROM "event_outbox" AS "o"
WHERE "o"."kind" = 'pull-request.review-dismissed'
  AND EXISTS (
    SELECT 1
    FROM "event_delivery" AS "d"
    WHERE "d"."event_id" = "o"."id"
      AND "d"."subscriber" = 'maintenance.retract-correction-of-dismissed-review'
  );
--> statement-breakpoint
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
  AND NOT EXISTS (
    SELECT 1
    FROM "event_outbox" AS "o"
    JOIN "event_delivery" AS "w" ON "w"."event_id" = "o"."id"
    WHERE "o"."kind" = 'github.review-dismissed.v1'
      AND "o"."payload" ->> 'workspaceId' = "p"."workspace_id"
      AND "o"."payload" ->> 'reviewId' = "d"."review"
      AND "w"."subscriber" = 'maintenance.retract-correction-of-dismissed-review'
      AND "w"."delivered_at" IS NULL
  )
),
"announced" AS (
  INSERT INTO "event_outbox" ("id", "kind", "payload")
  SELECT
    "id",
    'github.review-dismissed.v1',
    jsonb_build_object(
      'kind', 'github.review-dismissed.v1',
      'workspaceId', "workspace_id",
      'pullRequest', "url",
      'reviewId', "review_id"
    )
  FROM "dismissal"
  RETURNING "id"
)
INSERT INTO "event_delivery" ("event_id", "subscriber")
SELECT "id", 'maintenance.retract-correction-of-dismissed-review'
FROM "announced";
