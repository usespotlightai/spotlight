ALTER TABLE "workspace_token" DROP CONSTRAINT "workspace_token_run_attempt";--> statement-breakpoint
ALTER TABLE "workspace_token" DROP CONSTRAINT "workspace_token_issued_once";--> statement-breakpoint
DROP INDEX "workspace_token_run_id_idx";--> statement-breakpoint
DROP INDEX "workspace_token_workspace_name_idx";--> statement-breakpoint
DROP INDEX "workspace_token_issued_expiry_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_token_workspace_name_idx" ON "workspace_token" USING btree ("workspace_id","name") WHERE "workspace_token"."issued_by_trust_id" is null;--> statement-breakpoint
CREATE INDEX "workspace_token_issued_expiry_idx" ON "workspace_token" USING btree ("expires_at") WHERE "workspace_token"."issued_by_trust_id" is not null;--> statement-breakpoint
ALTER TABLE "workspace_token" DROP COLUMN "run_id";--> statement-breakpoint
ALTER TABLE "workspace_token" DROP COLUMN "run_attempt";--> statement-breakpoint
ALTER TABLE "run" DROP COLUMN "api_grant";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "setup";