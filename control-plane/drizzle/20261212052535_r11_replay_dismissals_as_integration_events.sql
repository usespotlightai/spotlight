-- Custom SQL migration file, put your code below! --
-- The replay of the dismissals stored before R11-P3-23 recorded each as the github context's domain event. Its subscriber hears the integration event github.review-dismissed.v1, so those deliveries were never claimed. Each one still waiting becomes that integration event, with the payload the outbox records for a live dismissal (it is delivered only to this subscriber, so no old history is sent anywhere else), so the correction the review recorded is retracted by the same rule.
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
