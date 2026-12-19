ALTER TABLE "runner_pool" DROP CONSTRAINT "runner_pool_working_copies_pull";--> statement-breakpoint
ALTER TABLE "runner_trust" DROP CONSTRAINT "runner_trust_working_copy_base";--> statement-breakpoint
ALTER TABLE "runner_pool" ADD COLUMN "working_copy_former_base" text;--> statement-breakpoint
ALTER TABLE "runner_trust" ADD COLUMN "working_copy_former_base" text;--> statement-breakpoint
ALTER TABLE "runner_pool" ADD CONSTRAINT "runner_pool_working_copies_pull" CHECK ((("runner_pool"."working_copy_base" is null and "runner_pool"."working_copy_former_base" is null) or "runner_pool"."working_copy_store" is not null) and ("runner_pool"."working_copy_store" is null or "runner_pool"."token_hash" is not null));--> statement-breakpoint
ALTER TABLE "runner_trust" ADD CONSTRAINT "runner_trust_working_copy_base" CHECK (("runner_trust"."working_copy_base" is null and "runner_trust"."working_copy_former_base" is null) or "runner_trust"."working_copy_store" is not null);