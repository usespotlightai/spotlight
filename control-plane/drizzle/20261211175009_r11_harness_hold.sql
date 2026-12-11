-- A harness's hold covers a rejected credential as well as a usage limit, so it keeps one table under a name for both (R11-P3-14).
ALTER TABLE "usage_limit_hold" RENAME TO "harness_hold";--> statement-breakpoint
ALTER TABLE "harness_hold" RENAME CONSTRAINT "usage_limit_hold_workspace_id_harness_pk" TO "harness_hold_workspace_id_harness_pk";--> statement-breakpoint
ALTER TABLE "harness_hold" RENAME CONSTRAINT "usage_limit_hold_strikes_positive" TO "harness_hold_strikes_positive";--> statement-breakpoint
ALTER TABLE "harness_hold" RENAME CONSTRAINT "usage_limit_hold_passed_probe" TO "harness_hold_passed_probe";--> statement-breakpoint
ALTER TABLE "harness_hold" RENAME CONSTRAINT "usage_limit_hold_probe_whole" TO "harness_hold_probe_whole";--> statement-breakpoint
-- Every hold kept so far is at a usage limit.
ALTER TABLE "harness_hold" ADD COLUMN "cause" text DEFAULT 'usage-limit' NOT NULL;--> statement-breakpoint
ALTER TABLE "harness_hold" ALTER COLUMN "cause" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "harness_hold" ADD CONSTRAINT "harness_hold_cause_known" CHECK ("harness_hold"."cause" in ('usage-limit', 'rejected-credential'));--> statement-breakpoint
-- The control plane still running while a deploy migrates reads and writes the old name; this view serves it, and drops in the next release.
CREATE VIEW "usage_limit_hold" AS SELECT * FROM "harness_hold";--> statement-breakpoint
ALTER VIEW "usage_limit_hold" ALTER COLUMN "cause" SET DEFAULT 'usage-limit';--> statement-breakpoint
ALTER TABLE "station_calibration" ADD COLUMN "unreached_runs" integer DEFAULT 0 NOT NULL;
