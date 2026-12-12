-- #1344 renamed a briefed memory's `handle` to `key` without rewriting what runs before it stored, so the product could not read any of them (R11-P3-37). Name each one by `key`, in the dispatch and in the briefed event alike. A memory that somehow holds both keeps its `key`; running this again changes nothing.
UPDATE "dispatch"
SET "briefed_memories" = "briefed_memories" || jsonb_build_object(
  'briefed', (
    SELECT coalesce(jsonb_agg(
      CASE WHEN "m" ? 'handle' THEN ("m" - 'handle') || jsonb_build_object('key', coalesce("m" -> 'key', "m" -> 'handle')) ELSE "m" END
      ORDER BY "at"
    ), '[]'::jsonb)
    FROM jsonb_array_elements(coalesce("briefed_memories" -> 'briefed', '[]'::jsonb)) WITH ORDINALITY AS "each"("m", "at")
  ),
  'omitted', (
    SELECT coalesce(jsonb_agg(
      CASE WHEN "m" ? 'handle' THEN ("m" - 'handle') || jsonb_build_object('key', coalesce("m" -> 'key', "m" -> 'handle')) ELSE "m" END
      ORDER BY "at"
    ), '[]'::jsonb)
    FROM jsonb_array_elements(coalesce("briefed_memories" -> 'omitted', '[]'::jsonb)) WITH ORDINALITY AS "each"("m", "at")
  )
)
WHERE jsonb_path_exists("briefed_memories", '$.briefed[*].handle')
  OR jsonb_path_exists("briefed_memories", '$.omitted[*].handle');
--> statement-breakpoint
UPDATE "event_outbox"
SET "payload" = jsonb_set("payload", '{memories}', ("payload" -> 'memories') || jsonb_build_object(
  'briefed', (
    SELECT coalesce(jsonb_agg(
      CASE WHEN "m" ? 'handle' THEN ("m" - 'handle') || jsonb_build_object('key', coalesce("m" -> 'key', "m" -> 'handle')) ELSE "m" END
      ORDER BY "at"
    ), '[]'::jsonb)
    FROM jsonb_array_elements(coalesce("payload" -> 'memories' -> 'briefed', '[]'::jsonb)) WITH ORDINALITY AS "each"("m", "at")
  ),
  'omitted', (
    SELECT coalesce(jsonb_agg(
      CASE WHEN "m" ? 'handle' THEN ("m" - 'handle') || jsonb_build_object('key', coalesce("m" -> 'key', "m" -> 'handle')) ELSE "m" END
      ORDER BY "at"
    ), '[]'::jsonb)
    FROM jsonb_array_elements(coalesce("payload" -> 'memories' -> 'omitted', '[]'::jsonb)) WITH ORDINALITY AS "each"("m", "at")
  )
))
WHERE "kind" = 'dispatch.briefed'
  AND (
    jsonb_path_exists("payload", '$.memories.briefed[*].handle')
    OR jsonb_path_exists("payload", '$.memories.omitted[*].handle')
  );
--> statement-breakpoint
-- Deliveries that gave up on reading such a run try again, now that it reads.
UPDATE "event_delivery"
SET "dead_lettered_at" = NULL, "attempts" = 0, "due_at" = now()
WHERE "dead_lettered_at" IS NOT NULL
  AND "delivered_at" IS NULL
  AND "last_error" = 'Cannot read properties of undefined (reading ''trim'')';
