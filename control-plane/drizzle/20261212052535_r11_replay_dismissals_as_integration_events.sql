-- Custom SQL migration file, put your code below! --
-- 20261212031929 stored its replays as the domain event, which their subscriber does not hear: each still waiting becomes the integration event it hears.
UPDATE "event_outbox" AS "o"
SET
  "kind" = 'github.review-dismissed.v1',
  "payload" = jsonb_build_object(
    'kind', 'github.review-dismissed.v1',
    'workspaceId', "o"."payload" -> 'workspaceId' ->> 'value',
    'pullRequest', "o"."payload" -> 'pullRequest' ->> 'value',
    'reviewId', "o"."payload" -> 'reviewId'
  )
WHERE "o"."kind" = 'pull-request.review-dismissed'
  AND EXISTS (
    SELECT 1
    FROM "event_delivery" AS "d"
    WHERE "d"."event_id" = "o"."id"
      AND "d"."subscriber" = 'maintenance.retract-correction-of-dismissed-review'
      AND "d"."delivered_at" IS NULL
      AND "d"."dead_lettered_at" IS NULL
  );
