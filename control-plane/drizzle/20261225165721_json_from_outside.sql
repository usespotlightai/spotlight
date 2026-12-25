-- The text of a row from before there was a largest size can take more than the 1 GB that Postgres can write, which would fail the migration, or more than a server can read, which would end it. Such a row is given the value `instead`.
CREATE FUNCTION "fitting_json"("value" jsonb, "instead" jsonb) RETURNS json LANGUAGE plpgsql STRICT AS $$
DECLARE
  "written" text;
BEGIN
  "written" := "value"::text;

  IF octet_length("written") <= 128 * 1024 * 1024 THEN
    RETURN "written"::json;
  END IF;

  RETURN "instead"::json;
EXCEPTION
  WHEN program_limit_exceeded OR out_of_memory THEN
    RETURN "instead"::json;
END
$$;--> statement-breakpoint
-- What takes less than 64 kB as it is stored is never too large, so the function is not called for it.
ALTER TABLE "effect" ALTER COLUMN "result" SET DATA TYPE json USING CASE WHEN pg_column_size("result") < 65536 THEN "result"::json ELSE "fitting_json"("result", 'null') END;--> statement-breakpoint
ALTER TABLE "event_outbox" ALTER COLUMN "payload" SET DATA TYPE json USING CASE WHEN pg_column_size("payload") < 65536 THEN "payload"::json ELSE "fitting_json"("payload", '{}') END;--> statement-breakpoint
ALTER TABLE "inbound_delivery" ALTER COLUMN "body" SET DATA TYPE json USING CASE WHEN pg_column_size("body") < 65536 THEN "body"::json ELSE "fitting_json"("body", '{}') END;--> statement-breakpoint
-- Only the inputs of a tool make an event this large. The rest of it stays readable.
ALTER TABLE "hook_firing" ALTER COLUMN "event" SET DATA TYPE json USING CASE WHEN pg_column_size("event") < 65536 THEN "event"::json ELSE "fitting_json"("event", "event" || '{"inputs": {}}') END;--> statement-breakpoint
ALTER TABLE "tool_use" ALTER COLUMN "inputs" SET DATA TYPE json USING CASE WHEN pg_column_size("inputs") < 65536 THEN "inputs"::json ELSE "fitting_json"("inputs", '{}') END;--> statement-breakpoint
DROP FUNCTION "fitting_json"(jsonb, jsonb);
