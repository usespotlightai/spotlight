-- An agent reads what it can do when its session starts. Sessions from before goals do not know them, so the team chat of
-- each agent goes on in a new session, which reads the latest messages again. One that works now keeps its session. Other
-- chats learn of goals with their next session, as clearing theirs would say that their working copy is no longer needed.
UPDATE "chat"
SET "session_id" = NULL, "session_tokens" = NULL, "session_window" = NULL
WHERE "scope" = 'main' AND "current_run_id" IS NULL;
