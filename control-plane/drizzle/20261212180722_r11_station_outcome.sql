CREATE TYPE "public"."run_send_back_cause" AS ENUM('base-moved', 'retracted', 'infrastructure-stop');--> statement-breakpoint
CREATE TYPE "public"."run_station_outcome" AS ENUM('succeeded', 'came-back', 'no-verdict');--> statement-breakpoint
ALTER TABLE "run_fact" ADD COLUMN "send_back_cause" "run_send_back_cause";--> statement-breakpoint
ALTER TABLE "run_fact" ADD COLUMN "station_outcome" "run_station_outcome";--> statement-breakpoint
CREATE INDEX "run_fact_station_outcome_unset_idx" ON "run_fact" USING btree ("run_id") WHERE "run_fact"."station_outcome" is null;