CREATE TYPE "public"."run_store_source" AS ENUM('line', 'workspace');--> statement-breakpoint
ALTER TABLE "run" ADD COLUMN "store_follows" "run_store_source";--> statement-breakpoint
CREATE INDEX "run_queued_store_follows_idx" ON "run" USING btree ("workspace_id","store_follows","line_id") WHERE "run"."store_follows" is not null and "run"."state" = 'queued';--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_store_follows_line" CHECK ("run"."store_follows" is distinct from 'line' or "run"."line_id" is not null);--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_store_follows_a_store" CHECK ("run"."store_follows" is null or "run"."working_copies" <> 'any');