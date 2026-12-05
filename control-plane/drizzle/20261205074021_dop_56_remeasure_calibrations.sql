-- Custom SQL migration file, put your code below! --
-- Calibration now reads success only on tasks people accepted without a correction (DOP-56). Readings are derived from the set's replays, which are read again until the next replay keeps a new one.
DELETE FROM "station_calibration";
