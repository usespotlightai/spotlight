CREATE TABLE "sandbox_ports" (
	"sandbox_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"ports" jsonb NOT NULL,
	"version" integer DEFAULT 0 NOT NULL
);
