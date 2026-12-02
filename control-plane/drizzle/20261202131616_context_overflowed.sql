ALTER TABLE "run_fact" ADD COLUMN "context_overflowed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "run_record" ADD COLUMN "context_overflowed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "run_usage" ADD COLUMN "context_overflowed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Runs recorded before this migration never said their context overflowed. Their journals still hold the harness's turn error, so mark each run whose own (not a subagent's) turn failed with a context overflow, as the journal reading now does.
DO $$
DECLARE
  "entry" record;
  "turn" jsonb;
  "error" text;
  "own" boolean;
BEGIN
  FOR "entry" IN
    SELECT "run_id", "attempt", "data"
    FROM "run_journal_entry"
    WHERE "type" = 'turn.ended' AND "data" IS NOT NULL
  LOOP
    BEGIN
      "turn" := convert_from(decode("entry"."data", 'base64'), 'UTF8')::jsonb;
    EXCEPTION WHEN others THEN
      CONTINUE;
    END;

    IF jsonb_typeof("turn") <> 'object' OR jsonb_typeof("turn" -> 'error') IS DISTINCT FROM 'string' THEN
      CONTINUE;
    END IF;

    "error" := "turn" ->> 'error';

    IF "turn" ->> 'stop' = 'failed'
      AND length("error") <= 400
      AND strpos("error", E'\n') = 0
      AND "error" ~* '\yprompt is too long\y|\yexceed(s|ed)? (the )?context (limit|window)\y|\yran out of room in the model''?s context window\y|\ycontext_length_exceeded\y|\ymaximum context length is [0-9]+ tokens\y|\yinput exceeds the context window\y'
    THEN
      "own" := coalesce("turn" ->> 'session', '') = '';

      IF NOT "own" THEN
        BEGIN
          "own" := NOT EXISTS (
            SELECT 1
            FROM "run_journal_entry" AS "child"
            WHERE "child"."run_id" = "entry"."run_id"
              AND "child"."attempt" = "entry"."attempt"
              AND "child"."type" = 'child.changed'
              AND convert_from(decode("child"."data", 'base64'), 'UTF8')::jsonb ->> 'child' = "turn" ->> 'session'
          );
        EXCEPTION WHEN others THEN
          "own" := false;
        END;
      END IF;

      IF "own" THEN
        UPDATE "run_usage" SET "context_overflowed" = true
        WHERE "run_id" = "entry"."run_id" AND "unknown_because" IS NULL;
        UPDATE "run_record" SET "context_overflowed" = true
        WHERE "run_id" = "entry"."run_id" AND "usage_recorded";
        UPDATE "run_fact" SET "context_overflowed" = true
        WHERE "run_id" = "entry"."run_id" AND "usage_recorded";
      END IF;
    END IF;
  END LOOP;
END
$$;
