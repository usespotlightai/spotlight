-- DOP-34: a scheduled search stops as superseded when a pattern's search takes its station.
-- DOP-33: what a search with a verdict compared on, and the tasks of a usage pattern it saw. Null for searches that ended before; the follow-through fills them in.
ALTER TYPE "public"."replay_search_stop_reason" ADD VALUE 'superseded' BEFORE 'requested';--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "search_end_compared_on" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "search_end_seen_tasks" integer;
