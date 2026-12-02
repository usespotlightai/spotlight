-- Custom SQL migration file, put your code below! ---- A run's usage now says whether its context overflowed. Usage recorded before never said so, but the journals still hold the harness's turn errors: mark each run whose own turn (not a subagent's) failed with a context overflow, as the journal reading does. Two simplifications: it counts an attempt whether or not the agent was handed over (an attempt that never reached the agent has no turns), and it takes a session as a subagent's when any child.changed of the attempt names it.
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
        -- A run's usage row for an attempt covers that attempt and the ones before it.
        UPDATE "run_usage" SET "context_overflowed" = true
        WHERE "run_id" = "entry"."run_id"
          AND "attempt" >= "entry"."attempt"
          AND "unknown_because" IS NULL
          AND NOT "context_overflowed";
        UPDATE "run_record"
        SET "context_overflowed" = true, "version" = "version" + 1
        WHERE "run_id" = "entry"."run_id" AND "usage_recorded" AND NOT "context_overflowed";
        UPDATE "run_fact" SET "context_overflowed" = true
        WHERE "run_id" = "entry"."run_id" AND "usage_recorded" AND NOT "context_overflowed";
      END IF;
    END IF;
  END LOOP;
END
$$;
