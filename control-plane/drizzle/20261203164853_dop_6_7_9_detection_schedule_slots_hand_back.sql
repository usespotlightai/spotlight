CREATE TABLE "usage_detection_schedule" (
	"line_id" text PRIMARY KEY NOT NULL,
	"sweep_due_at" timestamp (3) with time zone NOT NULL,
	"digested_at" timestamp (3) with time zone,
	"due_at" timestamp (3) with time zone NOT NULL,
	"job_attempts" integer DEFAULT 0 NOT NULL,
	"job_due_at" timestamp (3) with time zone,
	"waiting_since" timestamp (3) with time zone,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "usage_detection_schedule_attempts_not_negative" CHECK ("usage_detection_schedule"."job_attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "handed_back_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "handed_back_by" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "hand_back_reason" text;--> statement-breakpoint
CREATE INDEX "usage_detection_schedule_due_idx" ON "usage_detection_schedule" USING btree ("due_at");--> statement-breakpoint
ALTER TABLE "pattern" ADD CONSTRAINT "pattern_hand_back_while_surfaced" CHECK (("pattern"."handed_back_at" is null) = ("pattern"."handed_back_by" is null) and ("pattern"."handed_back_at" is null) = ("pattern"."hand_back_reason" is null) and ("pattern"."handed_back_at" is null or "pattern"."state" = 'surfaced'));