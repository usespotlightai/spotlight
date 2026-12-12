ALTER TABLE "run_fact" ADD COLUMN "corrected_at" timestamp (3) with time zone;--> statement-breakpoint
-- A correction that faults a run's own work now fails it at its station: the facts of corrected runs are projected again, 100 a pass, by CheckRunFacts.
UPDATE "run_fact" SET "station_outcome" = NULL WHERE "run_id" IN (SELECT "run_id" FROM "correction");
