-- Waits no more than this for each table, as everything else that needs the table then waits behind the migration.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
-- All five at once, so that it gives up before it has rewritten anything. In a block, as a plain LOCK needs a transaction around it.
DO $$
BEGIN
  LOCK TABLE "effect", "event_outbox", "inbound_delivery", "hook_firing", "tool_use" IN ACCESS EXCLUSIVE MODE;
END
$$;--> statement-breakpoint
-- A value from before there was a largest size can have a text of more than the 1 GB that Postgres can write, or than a server can read. Such a value is replaced by `instead`.
-- The size of the text is told without writing it, which takes several times its memory: only numbers such as 1e308 take far more in the text than in a jsonb. Next to them, control characters grow the most, to six times their size, so 85 MB stay below the 512 MB that a server can read. `#> '{}'` is the value itself, no longer compressed.
-- The numbers go through an array, as Postgres 18 takes minutes to read a million rows straight from jsonb_path_query.
CREATE FUNCTION "fitting_json"("value" jsonb, "instead" jsonb, "place" text) RETURNS json LANGUAGE plpgsql STRICT AS $$
DECLARE
  "size" bigint := pg_column_size("value" #> '{}') + (
    SELECT coalesce(sum(octet_length("number"::text)), 0)
    FROM jsonb_array_elements(jsonb_path_query_array("value", 'strict $.** ? (@ >= 1e21 || @ <= -1e21 || (@ < 1e-6 && @ > -1e-6))')) AS "number"
  );
BEGIN
  IF "size" <= 85 * 1024 * 1024 THEN
    RETURN "value"::json;
  END IF;

  RAISE WARNING 'Replaced the JSON of %, whose text takes about % bytes', "place", "size";
  RETURN "instead"::json;
END
$$;--> statement-breakpoint
-- What takes less than 16 kB as it is stored is never too large: compression makes it up to 255 times smaller, and the text of a number is less than 30 times larger, so it stays below 125 MB.
ALTER TABLE "effect" ALTER COLUMN "result" SET DATA TYPE json USING CASE WHEN pg_column_size("result") < 16384 THEN "result"::json ELSE "fitting_json"("result", 'null', 'effect ' || "scope" || ' ' || "key") END;--> statement-breakpoint
ALTER TABLE "event_outbox" ALTER COLUMN "payload" SET DATA TYPE json USING CASE WHEN pg_column_size("payload") < 16384 THEN "payload"::json ELSE "fitting_json"("payload", '{}', 'event_outbox ' || "id") END;--> statement-breakpoint
ALTER TABLE "inbound_delivery" ALTER COLUMN "body" SET DATA TYPE json USING CASE WHEN pg_column_size("body") < 16384 THEN "body"::json ELSE "fitting_json"("body", '{}', 'inbound_delivery ' || "seq") END;--> statement-breakpoint
-- Only the inputs of a tool make an event this large. The rest of it stays readable.
ALTER TABLE "hook_firing" ALTER COLUMN "event" SET DATA TYPE json USING CASE WHEN pg_column_size("event") < 16384 THEN "event"::json ELSE "fitting_json"("event", jsonb_build_object('tool', "event" -> 'tool', 'inputs', '{}'::jsonb, 'output', "event" -> 'output', 'failed', "event" -> 'failed'), 'hook_firing ' || "id") END;--> statement-breakpoint
ALTER TABLE "tool_use" ALTER COLUMN "inputs" SET DATA TYPE json USING CASE WHEN pg_column_size("inputs") < 16384 THEN "inputs"::json ELSE "fitting_json"("inputs", '{}', 'tool_use ' || "use_id") END;--> statement-breakpoint
DROP FUNCTION "fitting_json"(jsonb, jsonb, text);--> statement-breakpoint
-- Other migrations may follow in the same transaction.
SET LOCAL lock_timeout TO DEFAULT;
