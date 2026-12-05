ALTER TABLE "lesson" DROP CONSTRAINT "lesson_station_of_station_scope";--> statement-breakpoint
ALTER TABLE "lesson" ADD COLUMN "widenings" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "lesson" ADD CONSTRAINT "lesson_station_of_station_scope" CHECK ("lesson"."scope" <> 'station' or "lesson"."station_id" is not null);