CREATE TABLE "unattributed_correction" (
	"correction_id" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE "unattributed_correction" ADD CONSTRAINT "unattributed_correction_correction_id_correction_id_fk" FOREIGN KEY ("correction_id") REFERENCES "public"."correction"("id") ON DELETE cascade ON UPDATE no action;