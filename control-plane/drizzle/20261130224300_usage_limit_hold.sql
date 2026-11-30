CREATE TABLE "usage_limit_hold" (
	"workspace_id" text NOT NULL,
	"harness" text NOT NULL,
	"message" text NOT NULL,
	"resets_at" timestamp (3) with time zone NOT NULL,
	"reset_known" boolean NOT NULL,
	"hit_at" timestamp (3) with time zone NOT NULL,
	"run_id" text NOT NULL,
	CONSTRAINT "usage_limit_hold_workspace_id_harness_pk" PRIMARY KEY("workspace_id","harness")
);
