ALTER TABLE "station_calibration" ADD COLUMN "sent_back_runs" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "station_calibration" ADD COLUMN "sent_back_succeeded" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "station_calibration" ADD COLUMN "sent_back_tasks" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "station_calibration" ADD COLUMN "missed_claims" jsonb NOT NULL;