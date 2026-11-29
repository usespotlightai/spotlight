CREATE TYPE "public"."pattern_source" AS ENUM('corrections', 'usage');--> statement-breakpoint
ALTER TABLE "correction_pattern" RENAME TO "pattern";--> statement-breakpoint
ALTER TABLE "pattern" DROP CONSTRAINT "correction_pattern_dismissal_whole";--> statement-breakpoint
ALTER TABLE "pattern" DROP CONSTRAINT "correction_pattern_search_claim_while_surfaced";--> statement-breakpoint
ALTER TABLE "pattern_member" DROP CONSTRAINT "pattern_member_pattern_id_correction_pattern_id_fk";
--> statement-breakpoint
DROP INDEX "correction_pattern_line_key_idx";--> statement-breakpoint
DROP INDEX "correction_pattern_route_task_idx";--> statement-breakpoint
DROP INDEX "correction_pattern_team_idx";--> statement-breakpoint
DROP INDEX "correction_pattern_workspace_idx";--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "source" "pattern_source" DEFAULT 'corrections' NOT NULL;--> statement-breakpoint
ALTER TABLE "pattern_member" ADD CONSTRAINT "pattern_member_pattern_id_pattern_id_fk" FOREIGN KEY ("pattern_id") REFERENCES "public"."pattern"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pattern_line_key_idx" ON "pattern" USING btree ("line_id","key");--> statement-breakpoint
CREATE INDEX "pattern_route_task_idx" ON "pattern" USING btree ("route_task_id");--> statement-breakpoint
CREATE INDEX "pattern_team_idx" ON "pattern" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "pattern_workspace_idx" ON "pattern" USING btree ("workspace_id");--> statement-breakpoint
ALTER TABLE "pattern" ADD CONSTRAINT "pattern_dismissal_whole" CHECK (("pattern"."state" = 'dismissed') = ("pattern"."dismissed_until" is not null));--> statement-breakpoint
ALTER TABLE "pattern" ADD CONSTRAINT "pattern_search_claim_while_surfaced" CHECK ("pattern"."search_claimed_at" is null or "pattern"."state" = 'surfaced');