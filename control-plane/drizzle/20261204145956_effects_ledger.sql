CREATE TABLE "effect" (
	"scope" text NOT NULL,
	"key" text NOT NULL,
	"fingerprint" text NOT NULL,
	"state" text NOT NULL,
	"result" jsonb,
	"started_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp (3) with time zone,
	CONSTRAINT "effect_scope_key_pk" PRIMARY KEY("scope","key"),
	CONSTRAINT "effect_state_known" CHECK ("effect"."state" in ('started', 'settled')),
	CONSTRAINT "effect_settled_when_settled" CHECK (("effect"."state" = 'settled') = ("effect"."settled_at" is not null))
);
--> statement-breakpoint
CREATE INDEX "effect_started_at_idx" ON "effect" USING btree ("started_at");