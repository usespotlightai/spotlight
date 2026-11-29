CREATE TYPE "public"."usage_detector" AS ENUM('cost-outlier');--> statement-breakpoint
CREATE TYPE "public"."usage_waiting_for" AS ENUM('runs-on-new-config', 'runs', 'another-task', 'time');--> statement-breakpoint
DROP INDEX "pattern_line_key_idx";--> statement-breakpoint
ALTER TABLE "pattern" ALTER COLUMN "source" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "detector" "usage_detector";--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "station_id" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "finding" jsonb;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "settling_runs" integer;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "settling_waiting_for" "usage_waiting_for";--> statement-breakpoint
CREATE UNIQUE INDEX "pattern_line_source_key_idx" ON "pattern" USING btree ("line_id","source","key");--> statement-breakpoint
ALTER TABLE "pattern" ADD CONSTRAINT "pattern_usage_whole" CHECK (("pattern"."source" = 'usage') = ("pattern"."detector" is not null) and ("pattern"."source" = 'usage') = ("pattern"."station_id" is not null) and ("pattern"."source" = 'usage') = ("pattern"."finding" is not null));--> statement-breakpoint
ALTER TABLE "pattern" ADD CONSTRAINT "pattern_settling_while_fixing" CHECK (("pattern"."settling_runs" is null) = ("pattern"."settling_waiting_for" is null) and ("pattern"."settling_runs" is not null) = ("pattern"."source" = 'usage' and "pattern"."state" = 'fixing') and ("pattern"."settling_runs" is null or "pattern"."settling_runs" >= 0));--> statement-breakpoint
ALTER TABLE "pattern" ADD CONSTRAINT "pattern_history_check_of_corrections" CHECK ("pattern"."source" = 'corrections' or "pattern"."check_command" is null);