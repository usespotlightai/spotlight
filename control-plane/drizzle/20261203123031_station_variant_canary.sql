CREATE TYPE "public"."dispatch_variant_arm" AS ENUM('live', 'variant');--> statement-breakpoint
CREATE TABLE "station_variant" (
	"station_id" text PRIMARY KEY NOT NULL,
	"id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"line_id" text NOT NULL,
	"block" jsonb NOT NULL,
	"share" double precision NOT NULL,
	"opened_at" timestamp (3) with time zone NOT NULL,
	"ends_at" timestamp (3) with time zone NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "station_variant_share_check" CHECK ("station_variant"."share" >= 0.2 and "station_variant"."share" <= 0.5)
);
--> statement-breakpoint
ALTER TABLE "dispatch" ADD COLUMN "variant_id" text;--> statement-breakpoint
ALTER TABLE "dispatch" ADD COLUMN "variant_arm" "dispatch_variant_arm";--> statement-breakpoint
CREATE INDEX "dispatch_variant_idx" ON "dispatch" USING btree ("variant_id") WHERE "dispatch"."variant_id" is not null;--> statement-breakpoint
ALTER TABLE "dispatch" ADD CONSTRAINT "dispatch_variant_check" CHECK (("dispatch"."variant_id" is null) = ("dispatch"."variant_arm" is null) and ("dispatch"."variant_id" is null or ("dispatch"."kind" = 'task' and "dispatch"."station_fingerprint" is not null)));