// A replay restarts a run from its task's brief and starting commit. Only the
// station's first run of a task started from those alone: a later one answered
// a send-back, a moved base or a failed run, which a replay cannot see.
export const firstRunsOf = (
  runNumbers: ReadonlyMap<string, number>,
): ReadonlySet<string> =>
  new Set(
    [...runNumbers].flatMap(([run, number]) => (number === 1 ? [run] : [])),
  );
