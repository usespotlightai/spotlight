ALTER TABLE "sandbox" ADD COLUMN "working_copy_store" text;--> statement-breakpoint
ALTER TABLE "sandbox" ADD COLUMN "working_copy_base" text;--> statement-breakpoint
-- A live sandbox opened its working copy before Spotlight recorded where: take its pool's or trust's store as it is now.
UPDATE "sandbox"
SET "working_copy_store" = "runner_pool"."working_copy_store",
  "working_copy_base" = "runner_pool"."working_copy_base"
FROM "runner_pool"
WHERE "sandbox"."pool_id" = "runner_pool"."id"
  AND "sandbox"."host_id" IS NOT NULL
  AND "sandbox"."state" <> 'gone';--> statement-breakpoint
UPDATE "sandbox"
SET "working_copy_store" = "runner_trust"."working_copy_store",
  "working_copy_base" = "runner_trust"."working_copy_base"
FROM "runner_trust"
WHERE "sandbox"."trust_id" = "runner_trust"."id"
  AND "sandbox"."host_id" IS NOT NULL
  AND "sandbox"."state" <> 'gone';--> statement-breakpoint
ALTER TABLE "sandbox" ADD CONSTRAINT "sandbox_working_copies_placed" CHECK (("sandbox"."working_copy_base" is null or "sandbox"."working_copy_store" is not null) and ("sandbox"."working_copy_store" is null or "sandbox"."host_id" is not null));