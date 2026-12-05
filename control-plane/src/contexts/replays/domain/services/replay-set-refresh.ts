import {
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
import type { UnreplayableReason } from '@replays/domain/value-objects/unreplayable-reason';
import { firstOf } from '@shared-kernel/domain/item-at';

const DAY_MS = 24 * 60 * 60 * 1_000;

export const KEPT_RUN_MAX_AGE_MS = 90 * DAY_MS;

export const REPLAY_SET_REFRESH_EVERY_MS = 7 * DAY_MS;

export const UNFILLED_SET_REFRESH_EVERY_MS = DAY_MS;

// Later rounds of a task take room among recent runs, but only its first run can be picked.
export const REPLAY_SET_PICKED_FROM = 200;

// Kept runs that can never be replayed again, whatever the line becomes.
const RETIRING_REASONS: ReadonlySet<UnreplayableReason> = new Set([
  'asked-a-person',
]);

export interface RefreshCutoff {
  readonly before: Date;
  readonly unfilledBefore: Date;
  readonly size: number;
}

export const refreshCutoff = (at: Date): RefreshCutoff => ({
  before: new Date(at.getTime() - REPLAY_SET_REFRESH_EVERY_MS),
  unfilledBefore: new Date(at.getTime() - UNFILLED_SET_REFRESH_EVERY_MS),
  size: REPLAY_SET_SIZE,
});

export const isDueForRefresh = (
  set: ReplaySet,
  cutoff: RefreshCutoff,
): boolean =>
  !set.isAtGoneStation &&
  (set.refreshedAt === null ||
    set.refreshedAt < cutoff.before ||
    (set.entries.length < cutoff.size &&
      set.refreshedAt < cutoff.unfilledBefore));

export interface Originals {
  readonly outcomes: ReadonlyMap<string, OriginalOutcome>;
  readonly references: ReadonlyMap<string, AcceptedReference>;
  /** The station's first run of each task among the runs: the only ones a replay reproduces. */
  readonly firstRuns: ReadonlySet<string>;
  /** Runs of entries whose pinned reference gives the judge nothing. */
  readonly unresolved?: ReadonlySet<string>;
}

interface Pickable {
  readonly run: Replayable;
  readonly task: string;
  readonly outcome: OriginalOutcome;
}

const isTooOld = (endedAt: Date, at: Date): boolean =>
  at.getTime() - endedAt.getTime() > KEPT_RUN_MAX_AGE_MS;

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
    const picked = balancing ?? left[0];

    left.splice(left.indexOf(picked), 1);
    picks.push(picked);
    outcomes.push(picked.outcome);
  }

  return picks;
};

const repinsOf = (
  set: ReplaySet,
  references: ReadonlyMap<string, AcceptedReference>,
  unresolved: ReadonlySet<string>,
): ReadonlySet<string> =>
  new Set(
    set.entries
      .filter((entry) => {
        const fresh = references.get(entry.runId.value);

        return (
          unresolved.has(entry.runId.value) ||
          (fresh !== undefined && entry.reference.isOutdatedBy(fresh))
        );
      })
      .map((entry) => entry.runId.value),
  );

export const refreshOf = (
  set: ReplaySet,
  recent: readonly Replayable[],
  { outcomes, references, firstRuns, unresolved = new Set() }: Originals,
  at: Date,
  taskCaused: ReadonlySet<string> = new Set(),
): ReplaySetChanges => {
  const repins = repinsOf(set, references, unresolved);
  const unreplayable = new Set(
    recent
      .filter(
        (run) =>
          run.unreplayableReason !== null &&
          RETIRING_REASONS.has(run.unreplayableReason),
      )
      .map((run) => run.runId.value),
  );
  const retired = [...set.entries]
    .filter(
      (each) =>
        isTooOld(each.endedAt, at) ||
        unreplayable.has(each.runId.value) ||
        taskCaused.has(each.taskId.value) ||
        !firstRuns.has(each.runId.value) ||
        !references.has(each.runId.value) ||
        repins.has(each.runId.value),
    )
    .sort((one, other) => one.endedAt.getTime() - other.endedAt.getTime());
  const repinned = retired
    .filter(
      (each) =>
        repins.has(each.runId.value) &&
        firstRuns.has(each.runId.value) &&
        references.has(each.runId.value) &&
        !isTooOld(each.endedAt, at) &&
        !taskCaused.has(each.taskId.value),
    )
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
    recent.flatMap((run) =>
      run.unreplayableReason === null &&
      run.taskId !== null &&
      firstRuns.has(run.runId.value) &&
      references.has(run.runId.value) &&
      (run.stationId?.equals(set.station.stationId) ?? false) &&
      !taskCaused.has(run.taskId.value) &&
      !isTooOld(run.endedAt, at)
        ? [
            {
              run,
              task: run.taskId.value,
              outcome: originalOutcomeOf(outcomes, run.runId.value),
            },
          ]
        : [],
    ),
    kept.map((each) => each.taskId.value),
  );
  const added = filled(
    kept.map((each) => originalOutcomeOf(outcomes, each.runId.value)),
    pickable,
    REPLAY_SET_SIZE - kept.length,
  );

  return {
    add: [...repinned, ...added.map((each) => each.run)],
    remove: retired.map((each) => each.runId),
    references,
  };
};
