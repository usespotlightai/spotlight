import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type {
  RunEnding,
  Search,
} from '@replays/domain/aggregates/search.aggregate';
import type { CalibrationLack } from '@replays/domain/services/calibration-lack';
import { chargeOf } from '@replays/domain/services/replay-charge';
import { seedJudgedNone } from '@replays/domain/services/search-improvement';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { RunResult } from '@replays/domain/value-objects/replay-ending';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import {
  isReplayEndState,
  type ReplayEndState,
} from '@replays/domain/value-objects/replay-state';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const SUCCEEDED: Readonly<Record<RunResult, boolean>> = {
  completed: true,
  failed: false,
  exhausted: false,
  cancelled: false,
};

const UNCLAIMED_WAIT_MS = 60 * 60_000;

// A stop reaches an agent run within minutes, or its runner no longer obeys: looking on for ever would help nobody.
const AGENT_LEFT_MS = 24 * 60 * 60_000;

export const agentsLeftSince = (at: Date): Date =>
  new Date(at.getTime() - AGENT_LEFT_MS);

export interface SeenRun {
  readonly run: RunId;
  readonly phase: 'queued' | 'running' | 'ended';
  readonly failed: boolean;
  readonly started: boolean;
  readonly queuedAt: Date;
  readonly endedAt: Date | null;
}

// Whether the candidate a replay tried improved; null while that cannot be told yet.
export type ImprovementOf = (replayId: ReplayId) => boolean | null;

const endOf = (replay: Replay): ReplayEndState | null =>
  isReplayEndState(replay.current) ? replay.current : null;

const withReplays = (
  search: Search,
  replays: readonly Replay[],
  improvementOf: ImprovementOf,
  at: Date,
  runIds: () => RunId,
  seedUncalibrated: CalibrationLack | null,
): Search =>
  search.replayIds.reduce((reconciled, replayId) => {
    const replay = replays.find((each) => each.id.equals(replayId));
    const unended = reconciled.unendedReplays.some((each) =>
      each.equals(replayId),
    );

    if (!replay) {
      const awaitsStart = reconciled.replaysAwaitingStart.some((each) =>
        each.equals(replayId),
      );

      return unended && !awaitsStart
        ? reconciled.recordReplayEndState(
            replayId,
            'deleted',
            {
              spent: Money.none(reconciled.budget.ceiling.currency),
              unpriced: 0,
            },
            at,
            runIds,
            false,
          )
        : reconciled;
    }

    const charge = chargeOf(replay);
    const end = endOf(replay);
    const started = reconciled.replayStarted(replayId);
    const outcomes = replays.map((each) => each.outcome());

    if (!end || !unended) {
      return started.replaySpent(replayId, charge);
    }

    const improved = improvementOf(replayId);

    // Its end waits for a later look, rather than call the candidate no help.
    return improved === null
      ? started
      : started.recordReplayEndState(
          replayId,
          end,
          charge,
          at,
          runIds,
          improved,
          seedJudgedNone(started, replayId, outcomes),
          seedUncalibrated,
        );
  }, search);

const past = (since: Date | null, wait: number, at: Date): boolean =>
  since !== null && at.getTime() - since.getTime() >= wait;

export const searchRunEnding = (ended: {
  readonly outcome: RunResult;
  readonly asked: boolean;
  readonly started: boolean;
}): RunEnding => ({
  failed: !SUCCEEDED[ended.outcome] || ended.asked,
  started: ended.started,
});

const RUN_STATES = [
  'queued',
  'claimed',
  'suspended',
  'completed',
  'failed',
  'cancelled',
] as const;

export type RunState = (typeof RUN_STATES)[number];

export interface SearchRunFact {
  readonly run: RunId;
  readonly state: RunState;
  readonly askedAPerson: boolean;
  readonly started: boolean;
  readonly queuedAt: Date;
  readonly endedAt: Date | null;
}

const PHASE: Readonly<Record<RunState, SeenRun['phase']>> = {
  queued: 'queued',
  claimed: 'running',
  suspended: 'running',
  completed: 'ended',
  failed: 'ended',
  cancelled: 'ended',
};

const ENDED_AS: Readonly<Record<RunState, RunResult | null>> = {
  queued: null,
  claimed: null,
  suspended: null,
  completed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
};

export const seenRunOf = (fact: SearchRunFact): SeenRun => {
  const result = ENDED_AS[fact.state];

  return {
    run: fact.run,
    phase: PHASE[fact.state],
    failed:
      result === null ||
      searchRunEnding({
        outcome: result,
        asked: fact.askedAPerson,
        started: fact.started,
      }).failed,
    started: fact.started,
    queuedAt: fact.queuedAt,
    endedAt: fact.endedAt,
  };
};

export const cancelledUnclaimed = (
  runs: readonly SeenRun[],
  unclaimed: RunId,
  started: boolean,
  at: Date,
): readonly SeenRun[] =>
  runs.map((each) =>
    each.run.equals(unclaimed)
      ? { ...each, phase: 'ended', failed: true, started, endedAt: at }
      : each,
  );

export const runsToSee = (search: Search): readonly RunId[] => [
  ...(search.activeRun ? [search.activeRun] : []),
  ...search.awaitingAgentSpend.flatMap((each) =>
    each.runId ? [each.runId] : [],
  ),
];

export const unclaimedTooLong = (
  search: Search,
  runs: readonly SeenRun[],
  at: Date,
): RunId | null => {
  const activeRun = search.activeRun;
  const waiting = activeRun
    ? runs.find((each) => each.run.equals(activeRun))
    : undefined;

  return activeRun &&
    waiting?.phase === 'queued' &&
    past(waiting.queuedAt, UNCLAIMED_WAIT_MS, at)
    ? activeRun
    : null;
};

export const reconciled = (
  search: Search,
  replays: readonly Replay[],
  runs: readonly SeenRun[],
  improvementOf: ImprovementOf,
  at: Date,
  runIds: () => RunId,
  seedUncalibrated: CalibrationLack | null = null,
): Search => {
  let reconciled = withReplays(
    search,
    replays,
    improvementOf,
    at,
    runIds,
    seedUncalibrated,
  );
  const activeRun = reconciled.activeRun;
  const running = activeRun
    ? runs.find((each) => each.run.equals(activeRun))
    : undefined;

  if (activeRun && running?.phase === 'ended') {
    reconciled = reconciled.recordRunEnd(
      activeRun,
      { failed: running.failed, started: running.started },
      at,
      runIds,
    );
  } else if (activeRun && !running && !reconciled.isActive) {
    reconciled = reconciled.recordRunEnd(
      activeRun,
      { failed: true, started: false },
      at,
      runIds,
    );
  }

  return reconciled;
};
