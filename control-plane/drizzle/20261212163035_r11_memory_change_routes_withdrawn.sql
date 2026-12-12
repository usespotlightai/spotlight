-- #1344 replaced a memory-change route's upkeep proposal with a memory revision and its retirement. It dropped the old memory and upkeep tables without moving the patterns routed there, so such a pattern names neither and no longer loads (R11-P3-46).
-- None can be mapped: the upkeep proposal is gone, and no revision carries an old memory's id. A memory pattern goes only to a memory change, so it cannot keep its stage under another route either.
-- Its memory is gone, so the pattern is withdrawn, as Pattern.withdrawn does when its memory can no longer be compared: the row goes, and its members with it. Running this again changes nothing.
DELETE FROM "pattern"
WHERE "route_kind" = 'memory-change'
  AND (
    coalesce(btrim("route_revision_id"), '') = ''
    OR coalesce(btrim("route_retirement_id"), '') = ''
  );
