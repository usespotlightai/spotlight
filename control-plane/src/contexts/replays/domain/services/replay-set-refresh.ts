import {
  KEPT_RUN_MAX_AGE_MS,
  REPLAY_SET_SIZE,
  type Replayable,
  type ReplaySet,
  type ReplaySetChanges,
} from '@replays/domain/aggregates/replay-set.aggregate';
import {
  balancingPicks,
  newestOfEachTask,
} from '@replays/domain/services/balancing-picks';
import {
  type OriginalOutcome,
  originalOutcomeOf,
} from '@replays/domain/services/composition';
import type { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import type { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import type { UnreplayableReason } from '@replays/domain/value-objects/unreplayable-reason';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const MINUTE_MS = 60 * 1_000;

const DAY_MS = 24 * 60 * MINUTE_MS;

export const REPLAY_SET_REFRESH_EVERY_MS = 7 * DAY_MS;

export const UNFILLED_SET_REFRESH_EVERY_MS = 15 * MINUTE_MS;

// Later rounds of a task take room among recent runs, but only its first run can be picked.
export const REPLAY_SET_PICKED_FROM = 200;

// Kept runs that can never be replayed again, whatever the line becomes. Files gone from a briefing are more likely a fault of the storage, and a refresh is not told of them today; a run without a briefing or a starting point never got in.
const RETIRING_REASONS: ReadonlySet<UnreplayableReason> = new Set([
  'asked-a-person',
  'archive-gone',
  'task-gone',
]);

export const replayableUpToTheirAsk = <
  Run extends Pick<Replayable, 'runId' | 'unreplayableReason' | 'reason'>,
>(
  runs: readonly Run[],
  correctedAtTheirAsk: ReadonlySet<string>,
  outcomes: ReadonlyMap<string, OriginalOutcome>,
): readonly Run[] =>
  runs.map((run) =>
    correctedAtTheirAsk.has(run.runId.value) &&
    originalOutcomeOf(outcomes, run.runId.value) === 'sent-back'
      ? { ...run, unreplayableReason: null, reason: null }
      : run,
  );

export interface RefreshCutoff {
  readonly at: Date;
  readonly before: Date;
  readonly unfilledBefore: Date;
  readonly size: number;
}

export const refreshCutoff = (at: Date): RefreshCutoff => ({
  at,
  before: new Date(at.getTime() - REPLAY_SET_REFRESH_EVERY_MS),
  unfilledBefore: new Date(at.getTime() - UNFILLED_SET_REFRESH_EVERY_MS),
  size: REPLAY_SET_SIZE,
});

export const isDueForRefresh = (
  set: ReplaySet,
  cutoff: RefreshCutoff,
): boolean =>
  !set.isAtGoneStation &&
  (set.failedRefreshes === null || set.failedRefreshes.retryAt <= cutoff.at) &&
  (set.refreshedAt === null ||
    set.refreshedAt < cutoff.before ||
    (set.entries.length < cutoff.size &&
      set.refreshedAt < cutoff.unfilledBefore));

export interface Originals {
  readonly outcomes: ReadonlyMap<string, OriginalOutcome>;
  readonly references: ReadonlyMap<string, AcceptedReference>;
  /** The runs that are the station's first of their task. */
  readonly firstRuns: ReadonlySet<string>;
  /** Runs of entries whose pinned reference gives the judge nothing. */
  readonly unresolved?: ReadonlySet<string>;
}

export interface StationRuns {
  /** The runs to pick from, newest first. */
  readonly recent: readonly Replayable[];
  /** What is known now of the runs the set holds, however long ago they ended. One left out, or not known, stays. */
  readonly held: readonly Pick<Replayable, 'runId' | 'unreplayableReason'>[];
}

// What a refresh changes, and which of the runs it gives up and takes in again it only pins to another accepted change.
export interface RefreshChanges extends ReplaySetChanges {
  readonly repinned: readonly RunId[];
}

interface Pickable {
  readonly run: Replayable;
  readonly task: string;
  readonly outcome: OriginalOutcome;
}

const isTooOld = (endedAt: Date, at: Date): boolean =>
  at.getTime() - endedAt.getTime() > KEPT_RUN_MAX_AGE_MS;

// The runs a refresh may take in, whether or not it has room: accepted, replayable first runs of the station, not too old, not dropped by a person, of a task not blamed.
export const pickableRuns = (
  set: ReplaySet,
  runs: readonly Replayable[],
  { references, firstRuns }: Pick<Originals, 'references' | 'firstRuns'>,
  at: Date,
  taskCaused: ReadonlySet<string>,
): readonly { readonly run: Replayable; readonly task: string }[] =>
  runs.flatMap((run) =>
    run.unreplayableReason === null &&
    run.taskId !== null &&
    !set.wasDropped(run.runId) &&
    firstRuns.has(run.runId.value) &&
    references.has(run.runId.value) &&
    (run.stationId?.equals(set.station.stationId) ?? false) &&
    !taskCaused.has(run.taskId.value) &&
    !isTooOld(run.endedAt, at)
      ? [{ run, task: run.taskId.value }]
      : [],
  );

// Fills the room with runs of the shortest outcomes; where none is short, with the newest run whose outcome is known, and only then with one nobody knows the outcome of.
const filled = (
  setOutcomes: readonly OriginalOutcome[],
  newestFirst: readonly Pickable[],
  room: number,
): readonly Pickable[] => {
  const outcomes = [...setOutcomes];
  const left = [...newestFirst];
  const picks: Pickable[] = [];

  while (picks.length < room && left.length > 0) {
    const balancing = firstOf(balancingPicks(outcomes, left, 1));
    const picked =
      balancing ?? left.find((each) => each.outcome !== 'other') ?? left[0];

    left.splice(left.indexOf(picked), 1);
    picks.push(picked);
    outcomes.push(picked.outcome);
  }

  return picks;
};

// An entry re-pins when its pinned reference gives the judge nothing, when it was pinned with no stacks and its run has some now, or when it was pinned to its own work and is now on the sent-back side: its station kept a later run's work, and a run's own work is no reference for itself (R11-P1-88).
const repinsOf = (
  set: ReplaySet,
  references: ReadonlyMap<string, AcceptedReference>,
  unresolved: ReadonlySet<string>,
  outcomes: ReadonlyMap<string, OriginalOutcome>,
): ReadonlySet<string> =>
  new Set(
    set.entries
      .filter((entry) => {
        const fresh = references.get(entry.runId.value);
        const sentBackFromItself =
          fresh !== undefined &&
          originalOutcomeOf(outcomes, entry.runId.value) === 'sent-back' &&
          entry.reference.isOwnWorkOf(entry.runId) &&
          !fresh.isOwnWorkOf(entry.runId);

        return (
          unresolved.has(entry.runId.value) ||
          (fresh !== undefined && entry.reference.isOutdatedBy(fresh)) ||
          sentBackFromItself
        );
      })
      .map((entry) => entry.runId.value),
  );

export const refreshOf = (
  set: ReplaySet,
  { recent, held }: StationRuns,
  { outcomes, references, firstRuns, unresolved = new Set() }: Originals,
  at: Date,
  taskCaused: ReadonlySet<string> = new Set(),
): RefreshChanges => {
  const repins = repinsOf(set, references, unresolved, outcomes);
  const unreplayable = new Set(
    held
      .filter(
        (run) =>
          run.unreplayableReason !== null &&
          RETIRING_REASONS.has(run.unreplayableReason),
      )
      .map((run) => run.runId.value),
  );
  const mustLeave = (each: ReplaySetEntry): boolean =>
    isTooOld(each.endedAt, at) ||
    unreplayable.has(each.runId.value) ||
    taskCaused.has(each.taskId.value) ||
    !firstRuns.has(each.runId.value) ||
    !references.has(each.runId.value);
  const retired = set.entries
    .filter((each) => mustLeave(each) || repins.has(each.runId.value))
    .sort((one, other) => one.endedAt.getTime() - other.endedAt.getTime());
  const repinned = retired
    .filter((each) => !mustLeave(each))
    .map((each) => ({
      runId: each.runId,
      taskId: each.taskId,
      stationId: set.station.stationId,
      unreplayableReason: null,
      reason: null,
      endedAt: each.endedAt,
    })) satisfies Replayable[];
  const kept = [
    ...set.entries.filter((each) => !retired.includes(each)),
    ...repinned,
  ];
  const pickable = newestOfEachTask(
    pickableRuns(set, recent, { references, firstRuns }, at, taskCaused).map(
      (each) => ({
        ...each,
        outcome: originalOutcomeOf(outcomes, each.run.runId.value),
      }),
    ),
    kept.map((each) => each.taskId.value),
  );
  const added = filled(
    kept.map((each) => originalOutcomeOf(outcomes, each.runId.value)),
    pickable,
    REPLAY_SET_SIZE - kept.length,
  );
  const trade =
    kept.length + added.length < REPLAY_SET_SIZE
      ? NO_TRADE
      : tradedFor(
          set.entries
            .filter((each) => !retired.includes(each))
            .map((each) => ({
              runId: each.runId,
              endedAt: each.endedAt,
              outcome: originalOutcomeOf(outcomes, each.runId.value),
            })),
          [
            ...repinned.map((each) =>
              originalOutcomeOf(outcomes, each.runId.value),
            ),
            ...added.map((each) => each.outcome),
          ],
          pickable.filter((each) => !added.includes(each)),
        );

  return {
    add: [...repinned, ...[...added, ...trade.add].map((each) => each.run)],
    remove: [...retired.map((each) => each.runId), ...trade.remove],
    references,
    repinned: repinned.map((each) => each.runId),
  };
};

interface Tradable {
  readonly runId: RunId;
  readonly endedAt: Date;
  readonly outcome: OriginalOutcome;
}

interface Trade {
  readonly add: readonly Pickable[];
  readonly remove: readonly RunId[];
}

const NO_TRADE: Trade = { add: [], remove: [] };

// The oldest run of the outcome the set holds most of: the run a full set gives up first.
export const oldestOfCommonest = <
  T extends { readonly endedAt: Date; readonly outcome: OriginalOutcome },
>(
  oldestFirst: readonly T[],
  countOf: (outcome: OriginalOutcome) => number,
): T | undefined =>
  firstOf(
    [...oldestFirst].sort(
      (one, other) => countOf(other.outcome) - countOf(one.outcome),
    ),
  );

// A full set gives up its oldest runs of its most common outcome for the
// newest runs it lacks of a short one, even if older than those given up,
// while that evens the set out, so runs people send back still reach a set
// full of accepted ones. Re-pinned and added runs count towards the balance
// but are never given up.
const tradedFor = (
  kept: readonly Tradable[],
  stayingOutcomes: readonly OriginalOutcome[],
  newestFirst: readonly Pickable[],
): Trade => {
  const staying = [...kept].sort(
    (one, other) => one.endedAt.getTime() - other.endedAt.getTime(),
  );
  const left = [...newestFirst];
  const add: Pickable[] = [];
  const remove: RunId[] = [];

  for (;;) {
    const outcomes = [
      ...staying.map((each) => each.outcome),
      ...stayingOutcomes,
      ...add.map((each) => each.outcome),
    ];
    const picked = firstOf(balancingPicks(outcomes, left, 1));
    const countOf = (outcome: OriginalOutcome): number =>
      outcomes.filter((each) => each === outcome).length;
    const given = oldestOfCommonest(staying, countOf);

    if (
      !picked ||
      !given ||
      countOf(given.outcome) - countOf(picked.outcome) < 2
    ) {
      return { add, remove };
    }

    staying.splice(staying.indexOf(given), 1);
    left.splice(left.indexOf(picked), 1);
    remove.push(given.runId);
    add.push(picked);
  }
};
