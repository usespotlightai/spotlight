ALTER TABLE "correction" DROP CONSTRAINT "correction_pattern_classified";--> statement-breakpoint
ALTER TABLE "correction" DROP COLUMN "pattern_key";--> statement-breakpoint
ALTER TABLE "correction" DROP COLUMN "pattern_summary";--> statement-breakpoint
ALTER TABLE "correction" DROP COLUMN "pattern_type";--> statement-breakpoint
ALTER TABLE "correction" ADD CONSTRAINT "correction_pattern_classified" CHECK (("correction"."verdict" = 'pattern') = ("correction"."patterns" is not null));