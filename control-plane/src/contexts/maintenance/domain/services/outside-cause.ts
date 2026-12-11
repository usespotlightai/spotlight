export const OUTSIDE_CAUSES = ['base-moved', 'infrastructure-stop'] as const;

// Why a correction is no mistake of the run it corrects: the base branch gained conflicting work after the run pushed, or the person answered a run that stopped for a reason outside its station.
export type OutsideCause = (typeof OUTSIDE_CAUSES)[number];

// What GitHub last said of a pull request: whether it conflicts with its base now, its head, and the last head it read as merging cleanly.
export interface PullRequestMerging {
  readonly conflicts: boolean;
  readonly head: string | null;
  readonly cleanHead: string | null;
}

// A send-back of the head the reviewed run ended at, which the pull request still sits at and which merged cleanly into its base, but conflicts now: work merged into the base since caused the conflict, by commit order, and no change at the station prevents that.
export const outsideCauseOf = (
  pushed: readonly string[],
  merging: readonly PullRequestMerging[],
): OutsideCause | null =>
  merging.some(
    (each) =>
      each.conflicts &&
      each.head !== null &&
      each.head === each.cleanHead &&
      pushed.includes(each.head),
  )
    ? 'base-moved'
    : null;

// Why the run a person answered stopped, as Runs says: in its own work, or for a reason outside it.
export type AnsweredStop =
  | 'work'
  | 'refused'
  | 'setup'
  | 'infrastructure'
  | 'cancelled';

// The stops no change to the station's config prevents, such as a usage limit, a fetch that failed, or a lost runner.
const STOPS_OUTSIDE: ReadonlySet<AnsweredStop> = new Set([
  'setup',
  'infrastructure',
]);

// A person's answer to such a stop says nothing about the station's work, as "The limit has reset; try again." does not.
export const outsideCauseOfAnswer = (
  stop: AnsweredStop | null,
): OutsideCause | null =>
  stop !== null && STOPS_OUTSIDE.has(stop) ? 'infrastructure-stop' : null;

// Whether the cause explains the whole correction. An answer to a stop does. A send-back after the base moved may also name real findings beside the conflict, so it is still grouped, and counts against its run only for those.
export const explainsAll = (cause: OutsideCause): boolean =>
  cause === 'infrastructure-stop';
