ALTER TABLE "station_alert" ADD COLUMN "seen_run_ids" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
UPDATE "station_alert" SET "seen_run_ids" = ARRAY["last_seen_run_id"] WHERE "last_seen_run_id" IS NOT NULL;
