CREATE TABLE "kept_servers" (
	"workspace_id" text NOT NULL,
	"sandbox_key" text NOT NULL,
	"servers" jsonb NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "kept_servers_pkey" PRIMARY KEY("workspace_id","sandbox_key")
);
