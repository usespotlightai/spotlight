-- Custom SQL migration file, put your code below! --
-- A replay set now holds only the station's first run of each task, and calibration reads only those (DOP-60). Every set is due for a refresh, which lets later rounds go, and readings are derived from the set's replays, which are read again until the next replay keeps a new one.
UPDATE "replay_set" SET "refreshed_at" = NULL;--> statement-breakpoint
DELETE FROM "station_calibration";
