CREATE TYPE "public"."canary_aim" AS ENUM('pattern', 'no-worse');--> statement-breakpoint
ALTER TYPE "public"."canary_ending" ADD VALUE 'improved' BEFORE 'worse';--> statement-breakpoint
ALTER TYPE "public"."canary_ending" ADD VALUE 'likely-improved' BEFORE 'worse';--> statement-breakpoint
ALTER TYPE "public"."canary_ending" ADD VALUE 'no-effect' BEFORE 'worse';--> statement-breakpoint
ALTER TYPE "public"."canary_state" ADD VALUE 'no-effect' BEFORE 'inconclusive';--> statement-breakpoint
ALTER TYPE "public"."config_pull_request_close_reason" ADD VALUE 'canary-no-effect';--> statement-breakpoint
ALTER TABLE "canary" ADD COLUMN "aim" "canary_aim" DEFAULT 'no-worse' NOT NULL;--> statement-breakpoint
ALTER TABLE "canary" ADD COLUMN "harm_margin" double precision;--> statement-breakpoint
ALTER TABLE "canary" ADD COLUMN "decidable_by" timestamp (3) with time zone;--> statement-breakpoint
UPDATE "canary" SET "harm_margin" = "margin", "decidable_by" = "ends_at";--> statement-breakpoint
ALTER TABLE "canary" ALTER COLUMN "aim" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "canary" ALTER COLUMN "harm_margin" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "canary" ALTER COLUMN "decidable_by" SET NOT NULL;