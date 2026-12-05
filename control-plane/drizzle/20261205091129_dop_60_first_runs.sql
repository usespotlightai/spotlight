-- Custom SQL migration file, put your code below! --
-- Sets keep only each task's first run at the station (DOP-60): refresh every set, and re-read the derived calibrations.
UPDATE "replay_set" SET "refreshed_at" = NULL;--> statement-breakpoint
DELETE FROM "station_calibration";
