-- R11-P3-127: a push-pool provision that expires says when Spotlight refused the egress its runner came through.
ALTER TABLE "runner" ADD COLUMN "egress_refused_at" timestamp (3) with time zone;