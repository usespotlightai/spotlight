CREATE TABLE "run_session_total" (
	"run_id" text NOT NULL,
	"session" text NOT NULL,
	"amount" numeric(24, 12) NOT NULL,
	"currency" text NOT NULL,
	CONSTRAINT "run_session_total_run_id_session_pk" PRIMARY KEY("run_id","session"),
	CONSTRAINT "run_session_total_currency_code" CHECK ("run_session_total"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "run_session_total" ADD CONSTRAINT "run_session_total_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;