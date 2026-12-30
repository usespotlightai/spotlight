DROP INDEX "wake_up_in_flight_idx";--> statement-breakpoint
ALTER TABLE "wake_up" ADD COLUMN "lane" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "wake_up_lane_idx" ON "wake_up" USING btree ("agent_id","lane") WHERE "wake_up"."state" in ('admitted', 'started');--> statement-breakpoint
ALTER TABLE "wake_up" ADD CONSTRAINT "wake_up_known_lane" CHECK ("wake_up"."lane" between 0 and 3);