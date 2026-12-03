-- Custom SQL migration file, put your code below! --
-- A merged revert that named what it reverts by a squash or merge commit title found nothing before this migration. Its revert is delivered again, and now resolves the number in that title.
UPDATE "event_delivery"
SET
  "delivered_at" = NULL,
  "dead_lettered_at" = NULL,
  "attempts" = 0,
  "due_at" = now(),
  "last_error" = NULL
FROM "event_outbox"
WHERE "event_delivery"."event_id" = "event_outbox"."id"
  AND "event_delivery"."subscriber" = 'github.mark-reverted-pull-request'
  AND "event_outbox"."kind" = 'pull-request.revert-merged'
  AND "event_outbox"."payload" -> 'reverts' ->> 'kind' = 'title'
  AND (
    "event_outbox"."payload" -> 'reverts' ->> 'title' ~ ' \(#[0-9]+\)\s*$'
    OR "event_outbox"."payload" -> 'reverts' ->> 'title' ~ '^Merge pull request #[0-9]+ from \S+$'
  );
