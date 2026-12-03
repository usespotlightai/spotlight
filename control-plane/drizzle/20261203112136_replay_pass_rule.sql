ALTER TYPE "public"."unreplayable_reason" ADD VALUE 'asked-a-person' BEFORE 'repository-gone';--> statement-breakpoint
ALTER TABLE "station_calibration" ADD COLUMN "pass_rule" jsonb;