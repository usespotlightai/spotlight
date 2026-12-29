-- An agent reads what it can do when its session starts. Sessions from before goals do not know them, so each agent
-- goes on in a new session, which reads the latest messages again. One that works now keeps its session.
UPDATE "chat"
SET "session_id" = NULL, "session_tokens" = NULL, "session_window" = NULL
WHERE "agent_id" IS NOT NULL AND "current_run_id" IS NULL;
