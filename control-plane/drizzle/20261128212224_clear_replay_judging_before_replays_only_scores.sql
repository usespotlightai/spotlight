DELETE FROM "change_judging";--> statement-breakpoint
DELETE FROM "side_by_side_judging";--> statement-breakpoint
DELETE FROM "replay_check";--> statement-breakpoint
DELETE FROM "replay_search";--> statement-breakpoint
DELETE FROM "replay_run_decision";--> statement-breakpoint
DELETE FROM "replay";--> statement-breakpoint
DELETE FROM "replay_set_entry";--> statement-breakpoint
UPDATE "replay_set" SET "refreshed_at" = NULL, "last_refresh" = NULL;--> statement-breakpoint
DELETE FROM "replay_candidate" WHERE "claims" IS NULL OR "pass_threshold" IS NULL;--> statement-breakpoint
UPDATE "station_search_schedule" SET "pending_steps" = '[]'::jsonb, "steps_pending_since" = NULL;--> statement-breakpoint
UPDATE "station_search_schedule" SET "last_skip_reason" = NULL, "last_skip_at" = NULL WHERE "last_skip_reason"::text IN ('no-scoring', 'judge-disagrees-with-people');--> statement-breakpoint
DELETE FROM "inbox_request" WHERE "form"::text = 'judge-disagreement';
