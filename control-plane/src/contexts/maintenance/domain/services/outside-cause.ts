export const OUTSIDE_CAUSES = ['base-moved', 'infrastructure-stop'] as const;

// Why a correction is no mistake of the run it corrects: the base branch gained conflicting work after the run pushed, or the person answered a run that stopped for a reason outside its station.
export type OutsideCause = (typeof OUTSIDE_CAUSES)[number];

// What commit order says of a head pushed to the task's branch: whether it held its base branch's tip when it was pushed, and whether the base took work after that push, before the branch's next.
export interface PushOnBase {
  readonly head: string;
  readonly heldBase: boolean;
  readonly baseMovedSince: boolean;
}

// A send-back of a head the reviewed run pushed while it held its base, once the base took work after: a conflict it names came from those later merges, and no change at the station prevents that.
export const outsideCauseOf = (
  pushed: readonly string[],
  pushes: readonly PushOnBase[],
): OutsideCause | null =>
  pushes.some(
    (each) =>
      pushed.includes(each.head) && each.heldBase && each.baseMovedSince,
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
