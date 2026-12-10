import type { RunFailureCode } from '@shared-kernel/domain/value-objects/run-failure-code';

export const OUTSIDE_CAUSES = ['base-moved', 'infrastructure-stop'] as const;

// Why a correction is no mistake of the run it corrects: the base branch gained conflicting work after the run pushed, or the person answered a run that stopped for a reason outside its station.
export type OutsideCause = (typeof OUTSIDE_CAUSES)[number];

// What GitHub last said of a pull request: whether it conflicts with its base now, its head, and the last head it read as merging cleanly.
export interface PullRequestMerging {
  readonly conflicts: boolean;
  readonly head: string | null;
  readonly cleanHead: string | null;
}

// A send-back of the head the reviewed run ended at, which the pull request still sits at and which merged cleanly into its base, but conflicts now: work merged into the base since caused it, by commit order, and no change at the station prevents that.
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

// The run endings no change to the station's config prevents: a usage limit, a fetch or setup that never got the run going, no runner to run it, or a lost runner.
const INFRASTRUCTURE_STOPS: ReadonlySet<RunFailureCode> = new Set([
  'usage-limited',
  'unfetched',
  'unprepared',
  'unprovisioned',
  'start-gate-unanswered',
  'runner-lost',
]);

// A person's answer to a run that stopped for one of these says nothing about the station's work, as "The limit has reset; try again." does not.
export const outsideCauseOfAnswer = (
  failure: RunFailureCode | null,
): OutsideCause | null =>
  failure !== null && INFRASTRUCTURE_STOPS.has(failure)
    ? 'infrastructure-stop'
    : null;
