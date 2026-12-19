ALTER TABLE "harness_hold" ADD COLUMN "probe_trigger" text DEFAULT 'expiry' NOT NULL;--> statement-breakpoint
ALTER TABLE "harness_hold" ADD COLUMN "retry_requested_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "harness_hold" ADD COLUMN "retry_cooldown_until" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "harness_hold" ADD COLUMN "retry_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "run" ADD COLUMN "retry_probe_attempts" integer[] DEFAULT '{}'::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "harness_hold" ADD CONSTRAINT "harness_hold_retry_failures_counted" CHECK ("harness_hold"."retry_failures" >= 0);--> statement-breakpoint
ALTER TABLE "harness_hold" ADD CONSTRAINT "harness_hold_probe_trigger_known" CHECK ("harness_hold"."probe_trigger" in ('expiry', 'retry'));