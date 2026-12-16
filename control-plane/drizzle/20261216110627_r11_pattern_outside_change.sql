ALTER TABLE "pattern" ADD COLUMN "outside_change_fingerprint" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "outside_change_based_on" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "outside_change_live_since" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "outside_change_until" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "outside_change_pull_request" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "outside_change_search_id" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD CONSTRAINT "pattern_outside_change_whole" CHECK (("pattern"."outside_change_fingerprint" is null) = ("pattern"."outside_change_based_on" is null) and ("pattern"."outside_change_fingerprint" is null) = ("pattern"."outside_change_live_since" is null) and ("pattern"."outside_change_fingerprint" is null) = ("pattern"."outside_change_until" is null) and ("pattern"."outside_change_fingerprint" is not null or ("pattern"."outside_change_pull_request" is null and "pattern"."outside_change_search_id" is null)));