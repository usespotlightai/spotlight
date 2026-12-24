ALTER TABLE "memory_proposal" ADD COLUMN "written_folder" text;--> statement-breakpoint
ALTER TABLE "memory_proposal" ADD COLUMN "applied" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "memory_proposal_written_set_idx" ON "memory_proposal" USING btree ("written_set_id") WHERE "memory_proposal"."state" in ('opened', 'merged') and not "memory_proposal"."applied";--> statement-breakpoint
CREATE INDEX "memory_proposal_written_folder_idx" ON "memory_proposal" USING btree (lower("pull_request_repository"),"written_folder") WHERE "memory_proposal"."state" in ('opened', 'merged') and not "memory_proposal"."applied";--> statement-breakpoint
CREATE INDEX "memory_set_source_idx" ON "memory_set" USING btree ("workspace_id",lower("source_repository"),"source_path");--> statement-breakpoint
ALTER TABLE "memory_proposal" ADD CONSTRAINT "memory_proposal_applied_only_merged" CHECK (not "memory_proposal"."applied" or "memory_proposal"."state" = 'merged');