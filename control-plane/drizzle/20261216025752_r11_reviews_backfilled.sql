CREATE TABLE "reviews_backfilled" (
	"key" text PRIMARY KEY NOT NULL,
	"through" timestamp (3) with time zone NOT NULL
);
