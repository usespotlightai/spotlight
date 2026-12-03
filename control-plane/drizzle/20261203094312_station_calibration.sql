ALTER TYPE "public"."replay_search_stop_reason" ADD VALUE 'replay-uncalibrated' BEFORE 'requested';--> statement-breakpoint
ALTER TYPE "public"."search_skip_reason" ADD VALUE 'replay-off-live' BEFORE 'monthly-ceiling';--> statement-breakpoint
ALTER TYPE "public"."search_skip_reason" ADD VALUE 'replay-uncalibrated' BEFORE 'monthly-ceiling';--> statement-breakpoint
ALTER TYPE "public"."search_skip_reason" ADD VALUE 'calibrating' BEFORE 'monthly-ceiling';--> statement-breakpoint
CREATE TABLE "station_calibration" (
	"workspace_id" text NOT NULL,
	"team_id" text NOT NULL,
	"line_id" text NOT NULL,
	"station_id" text NOT NULL,
	"set_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"rubric_version" text,
	"replay_id" text NOT NULL,
	"runs" integer NOT NULL,
	"succeeded" integer NOT NULL,
	"paired_tasks" integer NOT NULL,
	"discordant_tasks" integer NOT NULL,
	"measured_at" timestamp (3) with time zone NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "station_calibration_config_idx" UNIQUE NULLS NOT DISTINCT("station_id","fingerprint","rubric_version")
);
--> statement-breakpoint
CREATE INDEX "station_calibration_station_measured_idx" ON "station_calibration" USING btree ("station_id","measured_at");--> statement-breakpoint
CREATE INDEX "station_calibration_set_idx" ON "station_calibration" USING btree ("set_id");