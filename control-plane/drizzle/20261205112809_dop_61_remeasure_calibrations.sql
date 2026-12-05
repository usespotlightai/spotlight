-- Custom SQL migration file, put your code below! --
-- Calibration now also reads replays of first runs people sent back (DOP-61). Readings are derived from the set's replays and are read again.
DELETE FROM "station_calibration";
