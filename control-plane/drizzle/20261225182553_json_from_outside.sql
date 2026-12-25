ALTER TABLE "effect" ALTER COLUMN "result" SET DATA TYPE json;--> statement-breakpoint
ALTER TABLE "event_outbox" ALTER COLUMN "payload" SET DATA TYPE json;--> statement-breakpoint
ALTER TABLE "inbound_delivery" ALTER COLUMN "body" SET DATA TYPE json;--> statement-breakpoint
ALTER TABLE "hook_firing" ALTER COLUMN "event" SET DATA TYPE json;--> statement-breakpoint
ALTER TABLE "tool_use" ALTER COLUMN "inputs" SET DATA TYPE json;