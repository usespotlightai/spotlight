-- A usage pattern's recurrences in the window before its search's change merged, kept because run digests are purged after 30 days.
ALTER TABLE "pattern" ADD COLUMN "search_fix_before" jsonb;
