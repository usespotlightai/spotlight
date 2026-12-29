import { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
import { DeleteReplayRunDecisions } from '@replays/application/services/delete-replay-run-decisions.service';
import { DeleteReplays } from '@replays/application/services/delete-replays.service';
import { DispatchReplayRuns } from '@replays/application/services/dispatch-replay-runs.service';
import { HoldSetStartingPoints } from '@replays/application/services/hold-set-starting-points.service';
import {
  changeJudgingRequestsFor,
  InMemoryChangeJudgings,
  judgedOnce,
} from '@replays/application/services/judgings.fake-spec';
import { RecordLineChange } from '@replays/application/services/record-line-change.service';
import { RecordReplayChangeReview } from '@replays/application/services/record-replay-change-review.service';
import { RecordReplayRunEnding } from '@replays/application/services/record-replay-run-ending.service';
import {
  RecordReplayRunUsage,
  type ReplayRunUsageReceived,
} from '@replays/application/services/record-replay-run-usage.service';
import { RecordReplayVerdict } from '@replays/application/services/record-replay-verdict.service';
import {
  REPLAY_REVISION_ATTEMPTS,
  REPLAY_REVISION_PAUSE_MS,
} from '@replays/application/services/replay-revisions';
import type { ReplayRunOrder } from '@replays/application/services/replay-run-dispatch.service';
import {
  acceptedChangesFor,
  CLOCK,
  FakeChangeReview,
  FakeInsights,
  FakePulledChanges,
  FakeSuppliers,
  IDS,
  InMemoryReplayRunDecisions,
  InMemoryReplays,
  liveFrom,
  STATION_VIEW,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { RequestReplayJudging } from '@replays/application/services/request-replay-judging.service';
import { RequestReplayRecheck } from '@replays/application/services/request-replay-recheck.service';
import { RequestReplayRejudging } from '@replays/application/services/request-replay-rejudging.service';
import { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import {
  ReplayRunDecision,
  type ReplayRunOwner,
} from '@replays/domain/aggregates/replay-run-decision.aggregate';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import { MAX_QUEUE_ATTEMPTS } from '@replays/domain/entities/replay-entry.entity';
import { ReplayJudgingRequested } from '@replays/domain/events/replay-judging-requested.event';
import type { ReplayRecheckRequested } from '@replays/domain/events/replay-recheck-requested.event';
import type { ReplayRejudgingRequested } from '@replays/domain/events/replay-rejudging-requested.event';
import { ReplayStopped } from '@replays/domain/events/replay-stopped.event';
import { DispatchSlotTakenError } from '@replays/domain/exceptions/dispatch-slot-taken.error';
import { ReplayVersionConflictError } from '@replays/domain/exceptions/replay-version-conflict.error';
import {
  aBudget,
  aReplay,
  aSearch,
  aSet,
  BY,
  candidateOf,
  concludedAll,
  endOf,
  FINGERPRINT,
  JUDGE,
  later,
  LIVE_FINGERPRINT,
  measuresOf,
  NOW,
  SEARCH_ID,
  slots,
  STATION,
} from '@replays/domain/replays.fake-spec';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import {
  REPLAY_RUNS_AT_ONCE,
  replayRunsAtOnce,
} from '@replays/domain/services/replay-dispatch';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import {
  ChangeChecks,
  type StackStatus,
} from '@replays/domain/value-objects/change-checks.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import {
  type ClaimMarks,
  ONE_CLAIM_MARK,
  TWO_CLAIM_MARKS,
} from '@replays/domain/value-objects/judging-attempt';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const NO_HOSTS = { of: async () => null };

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;

const LOGGER: LoggerPort = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const dispatching = () =>
  new DispatchReplayRuns(
    memory.replayRepository,
    memory.candidateRepository,
    memory.searchRepository,
    suppliers.dispatch,
    NO_HOSTS,
    IDS,
    CLOCK,
    TRANSACTION,
    LOGGER,
  );

beforeEach(async () => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  await memory.candidateRepository.add(candidateOf('searched'));
});

const handedTheAnswer = (oracle: Candidate) => {
  const replay = Replay.start({
    judge: A_TEAM_JUDGE,
    id: ReplayId.of('replay_oracle'),
    set: aSet(3).snapshot,
    candidate: oracle.asReplayed,
    baseline: false,
    ceiling: Money.ceiling(10, 'USD'),
    at: NOW,
    by: BY,
    oracle: {
      answers: [
        { run: RunId.of('original_0'), answer: 'accepted' },
        { run: RunId.of('original_1'), answer: 'sent-back' },
      ],
      live: candidateOf('live').asReplayed,
      against: concludedAll(
        aReplay({
          id: 'replay_live',
          candidate: candidateOf('live'),
          baseline: true,
        }),
      ).asOracleReference,
    },
  });

  replay.pullEvents();
  return replay;
};

describe('DispatchReplayRuns', () => {
  it('queues as many of a team’s replay runs as it allows at once, under each replay’s candidate', async () => {
    await memory.replayRepository.add(aReplay({ id: 'replay_a', count: 3 }));
    await memory.replayRepository.add(
      aReplay({ id: 'replay_b', count: 3, at: later(1) }),
    );

    await dispatching().processDue();

    expect(suppliers.dispatch.dispatched).toHaveLength(REPLAY_RUNS_AT_ONCE);
    expect(
      suppliers.dispatch.dispatched.map((each) => each.original.value),
    ).toEqual(['original_0', 'original_1']);
    expect(suppliers.dispatch.dispatched[0]?.block.key).toBe('build');
    expect(
      suppliers.dispatch.dispatched.every((each) => each.answer === null),
    ).toBe(true);
    expect(memory.replays.get('replay_a')?.unconfirmed).toEqual([]);
    expect(memory.replays.get('replay_b')?.current).toBe('queued');

    await dispatching().processDue();
    expect(suppliers.dispatch.dispatched).toHaveLength(REPLAY_RUNS_AT_ONCE);
  });

  it('hands each run of a replay handed the answer the answer stored for its original when it started', async () => {
    const oracle = Candidate.oracleOf(candidateOf('live'), {
      id: CandidateId.of('candidate_oracle'),
      at: NOW,
    });
    const replay = handedTheAnswer(oracle);

    await memory.candidateRepository.add(oracle);
    await memory.replayRepository.add(replay);

    await dispatching().processDue();
    await dispatching().processDue();

    expect(
      suppliers.dispatch.dispatched.map((each) => [
        each.original.value,
        each.answer,
      ]),
    ).toEqual([
      ['original_0', 'accepted'],
      ['original_1', 'sent-back'],
    ]);
  });

  it('ends an entry Work cannot queue, and moves on to the next', async () => {
    await memory.replayRepository.add(aReplay({ count: 2 }));
    suppliers.dispatch.unqueued = {
      queued: false,
      unreplayableReason: 'archive-gone',
    };

    await dispatching().processDue();

    expect(
      memory.replays
        .get('replay_1')
        ?.entries.map((each) => each.unreplayableReason),
    ).toEqual(['archive-gone', 'archive-gone']);
    expect(memory.replays.get('replay_1')?.current).toBe('finished');
  });

  it('queues a search’s replay runs at the search’s own concurrency, only while the search is active', async () => {
    const search = aSearch({ budget: aBudget({ concurrency: 3 }) });

    await memory.searchRepository.add(search);
    await memory.replayRepository.add(aReplay({ id: 'replay_team', count: 4 }));
    await memory.replayRepository.add(
      aReplay({ id: 'replay_search', count: 5, searchId: search.id }),
    );

    await dispatching().processDue();

    const queued = (id: string) =>
      memory.replays.get(id)?.entries.filter((each) => each.run !== null)
        .length;

    expect(queued('replay_team')).toBe(REPLAY_RUNS_AT_ONCE);
    expect(queued('replay_search')).toBe(3);

    await memory.searchRepository.save(search.turnOff(NOW));
    await memory.replayRepository.add(
      aReplay({ id: 'replay_late', count: 2, searchId: search.id }),
    );
    await dispatching().processDue();

    expect(queued('replay_late')).toBe(0);
  });

  it('queues the runs of a team that replays for a search only', async () => {
    const search = aSearch({ budget: aBudget({ concurrency: 3 }) });

    await memory.searchRepository.add(search);
    await memory.replayRepository.add(
      aReplay({ count: 5, searchId: search.id }),
    );
    await dispatching().processDue();

    expect(suppliers.dispatch.dispatched).toHaveLength(3);
  });

  it('reserves as many runs at once as the workspace’s runners have room for, less those of its other teams', async () => {
    const rooms = 40;
    const others = 3;
    const reservedWith = async (elsewhere: number) => {
      memory = new InMemoryReplays();
      await memory.candidateRepository.add(candidateOf('searched'));
      for (const at of Array.from({ length: 12 }).keys()) {
        await memory.replayRepository.add(
          aReplay({ id: `replay_${at}`, count: 1 }),
        );
      }
      if (elsewhere > 0) {
        const theirs = aReplay({
          id: 'replay_theirs',
          count: elsewhere,
        }).reserving(
          Array.from({ length: elsewhere }, (_, slot) => slot),
          () => RunId.of(IDS.generate()),
          NOW,
        );

        vi.spyOn(theirs, 'teamId', 'get').mockReturnValue(
          TeamId.of('team_other'),
        );
        memory.replays.set('replay_theirs', theirs);
      }
      await new DispatchReplayRuns(
        memory.replayRepository,
        memory.candidateRepository,
        memory.searchRepository,
        suppliers.dispatch,
        { of: async () => rooms },
        IDS,
        CLOCK,
        TRANSACTION,
        LOGGER,
      ).processDue();

      return [...memory.replays.values()]
        .filter((each) => !each.searchId && each.id.value !== 'replay_theirs')
        .flatMap((each) => each.occupying).length;
    };
    const alone = await reservedWith(0);

    expect(alone).toBe(replayRunsAtOnce(rooms));
    expect(await reservedWith(others)).toBe(alone - others);
  });
});

describe('DispatchReplayRuns when Work fails', () => {
  it('counts the failure against the one entry, and still queues the others', async () => {
    await memory.replayRepository.add(aReplay({ count: 2 }));
    let calls = 0;
    const dispatch = suppliers.dispatch.dispatch;
    suppliers.dispatch.dispatch = async (order) => {
      calls += 1;
      if (calls === 1) {
        throw new Error('the store answered 503');
      }
      return dispatch(order);
    };

    await dispatching().processDue();

    const [first, second] = memory.replays.get('replay_1')?.entries ?? [];
    expect(first.queueAttempts).toBe(1);
    expect(first.queued).toBe(false);
    expect(second.queued).toBe(true);
    expect(second.fingerprint).not.toBeNull();
  });

  const conflictingFrom = (first: number, count: number) => {
    const repository = memory.replayRepository;
    const save = repository.save;
    let saves = 0;
    repository.save = async (replay) => {
      saves += 1;
      if (saves >= first && saves < first + count) {
        throw new ReplayVersionConflictError(replay.id.value);
      }
      return save(replay);
    };
    const warned: string[] = [];
    const noted: unknown[] = [];
    const dispatcher = new DispatchReplayRuns(
      repository,
      memory.candidateRepository,
      memory.searchRepository,
      suppliers.dispatch,
      NO_HOSTS,
      IDS,
      CLOCK,
      TRANSACTION,
      {
        debug: () => {},
        info: (fields: unknown) => {
          noted.push(fields);
        },
        warn: (_fields: unknown, message: string) => {
          warned.push(message);
        },
        error: () => {},
      },
    );

    return { dispatcher, warned, noted };
  };

  it('confirms a run Work queued on the replay another write changed first, in the same turn', async () => {
    await memory.replayRepository.add(aReplay({ count: 1 }));
    const { dispatcher, warned, noted } = conflictingFrom(2, 1);

    await dispatcher.processDue();

    expect(warned).toEqual([]);
    expect(noted).toEqual([]);
    expect(suppliers.dispatch.dispatched).toHaveLength(1);
    expect(memory.replays.get('replay_1')?.entries[0]).toMatchObject({
      queued: true,
      queueAttempts: 0,
    });
  });

  it(`counts no failure when the replay changed under the confirmation ${REPLAY_REVISION_ATTEMPTS} times in a row, and confirms it on the next turn`, async () => {
    await memory.replayRepository.add(aReplay({ count: 1 }));
    const { dispatcher, warned, noted } = conflictingFrom(
      2,
      REPLAY_REVISION_ATTEMPTS,
    );

    await dispatcher.processDue();

    expect(warned).toEqual([]);
    expect(noted).toEqual([
      {
        replayId: 'replay_1',
        runId: suppliers.dispatch.dispatched[0]?.run.value,
      },
    ]);
    expect(suppliers.dispatch.dispatched).toHaveLength(1);
    expect(memory.replays.get('replay_1')?.entries[0]).toMatchObject({
      queued: false,
      queueAttempts: 0,
    });

    await dispatcher.processDue();

    expect(memory.replays.get('replay_1')?.entries[0]?.queued).toBe(true);
  });

  it('requests Work to cancel a run reserved for a replay stopped before it was queued, freeing its slot only once Work says it never was', async () => {
    await memory.replayRepository.add(aReplay({ count: 2 }));
    suppliers.dispatch.dispatch = async () => {
      throw new Error('down');
    };
    await dispatching().processDue();
    const replay = memory.replays.get('replay_1');
    await memory.replayRepository.save(
      present(replay).stop(later(1), BY, 'search-ended'),
    );
    const queuedRun =
      memory.replays.get('replay_1')?.entries[0]?.run?.value ?? '';
    suppliers.dispatch.queuedRuns.add(queuedRun);

    await dispatching().processDue();

    expect(
      suppliers.dispatch.cancelled.map((each) => each.leaveRunAsIs),
    ).toEqual([false, false]);
    const after = memory.replays.get('replay_1');
    expect(after?.occupying.map((each) => each.run?.value)).toEqual([
      queuedRun,
    ]);
    expect(after?.occupying[0]?.fingerprint).not.toBeNull();
  });

  it(`gives up on a run Work failed to queue ${MAX_QUEUE_ATTEMPTS} times only once Work says it never queued it, and keeps one it queued`, async () => {
    await memory.replayRepository.add(aReplay({ count: 2 }));
    suppliers.dispatch.dispatch = async () => {
      throw new Error('down');
    };

    for (let turn = 0; turn < MAX_QUEUE_ATTEMPTS; turn += 1) {
      await dispatching().processDue();
    }
    expect(suppliers.dispatch.cancelled).toEqual([]);
    expect(memory.replays.get('replay_1')?.occupying).toHaveLength(2);

    suppliers.dispatch.queuedRuns.add(
      memory.replays.get('replay_1')?.entries[1]?.run?.value ?? '',
    );
    await dispatching().processDue();

    expect(
      suppliers.dispatch.cancelled.map((each) => each.leaveRunAsIs),
    ).toEqual([true, true]);
    const [first, second] = memory.replays.get('replay_1')?.entries ?? [];
    expect(first.unreplayableReason).toBe('dispatch-failed');
    expect(second.queued).toBe(true);
    expect(memory.replays.get('replay_1')?.occupying).toHaveLength(1);
  });

  it('cancels a run it queued for a replay stopped meanwhile, though Work already has it, and no other', async () => {
    await memory.replayRepository.add(aReplay({ count: 2 }));

    const { cancel, dispatch } = suppliers.dispatch;
    const orders: ReplayRunOrder[] = [];
    const cancelledFor: ReplayRunOwner[] = [];

    suppliers.dispatch.dispatch = async (order) => {
      orders.push(order);
      if (orders.length === 2) {
        await memory.replayRepository.save(
          present(memory.replays.get('replay_1')).stop(later(1), BY, 'stale'),
        );
      }
      return dispatch(order);
    };
    suppliers.dispatch.cancel = async (run, owner, leaveRunAsIs) => {
      cancelledFor.push(owner);
      return cancel(run, owner, leaveRunAsIs);
    };
    await dispatching().processDue();

    const { memories } = candidateOf('searched');
    const owner = {
      workspaceId: STATION.workspaceId,
      teamId: STATION.teamId,
      replayId: ReplayId.of('replay_1'),
    };

    expect(suppliers.dispatch.cancelled).toEqual([
      { run: orders[1]?.run.value, leaveRunAsIs: false },
    ]);
    expect(cancelledFor).toEqual([owner]);
    expect(orders[1]).toMatchObject({
      owner,
      lineId: STATION.lineId,
      stationId: STATION.stationId,
      line: null,
      memories,
    });

    // The next turn cancels a run reserved for it that Work never had.
    memory.replays.clear();
    await memory.replayRepository.add(
      aReplay({ count: 1 })
        .reserving([0], () => RunId.of('run_reserved'), NOW)
        .stop(later(1), BY, 'stale'),
    );
    await dispatching().processDue();

    expect(cancelledFor).toEqual([owner, owner]);
  });

  it('reserves the runs of a team’s other replays when another replay took a slot of one', async () => {
    await memory.replayRepository.add(aReplay({ id: 'replay_1', count: 1 }));
    await memory.replayRepository.add(aReplay({ id: 'replay_2', count: 1 }));

    const { save } = memory.replayRepository;

    memory.replayRepository.save = async (replay) => {
      memory.replayRepository.save = save;
      throw new DispatchSlotTakenError(replay.dispatchPool);
    };
    await dispatching().processDue();

    expect(memory.replays.get('replay_1')?.occupying).toEqual([]);
    expect(memory.replays.get('replay_2')?.occupying).toHaveLength(1);
  });

  it('reserves the runs of a team’s other replays when one changed under its reservation', async () => {
    await memory.replayRepository.add(aReplay({ id: 'replay_1', count: 1 }));
    await memory.replayRepository.add(aReplay({ id: 'replay_2', count: 1 }));

    await conflictingFrom(1, 1).dispatcher.processDue();

    expect(memory.replays.get('replay_1')?.occupying).toEqual([]);
    expect(memory.replays.get('replay_2')?.occupying).toHaveLength(1);
  });
});

describe('DispatchReplayRuns without the candidate', () => {
  it('cancels the run in Work and ends the entry as unfit, so it takes no slot', async () => {
    await memory.replayRepository.add(aReplay({ count: 1 }));
    memory.candidates.clear();

    await dispatching().processDue();
    await dispatching().processDue();

    const replay = memory.replays.get('replay_1');
    expect(
      suppliers.dispatch.cancelled.map((each) => each.leaveRunAsIs),
    ).toEqual([false]);
    expect(replay?.entries[0]?.unreplayableReason).toBe('candidate-unfit');
    expect(replay?.occupying).toEqual([]);
  });
});

const noteLineChanged = () =>
  new RecordLineChange(
    memory.setRepository,
    memory.whileRunsStart(),
    memory.candidateRepository,
    suppliers.lines,
    suppliers.configs,
    TRANSACTION,
    CLOCK,
  );

describe('RecordLineChange', () => {
  it('stops a replay handed the answer once the live config it replays is no longer live', async () => {
    const set = aSet(3);
    const oracle = Candidate.oracleOf(candidateOf('live'), {
      id: CandidateId.of('candidate_oracle'),
      at: NOW,
    });
    await memory.setRepository.add(set);
    await memory.candidateRepository.add(oracle);
    await memory.replayRepository.add(handedTheAnswer(oracle));

    await noteLineChanged().staleOraclesStopped(LineId.of('line_1'));
    expect(memory.replays.get('replay_oracle')?.stoppedAt).toBeNull();

    const live = liveFrom(suppliers.configs);
    suppliers.configs.live = async () => ({
      ...(await live()),
      fingerprint: LIVE_FINGERPRINT,
    });
    await noteLineChanged().staleOraclesStopped(LineId.of('line_1'));
    expect(memory.replays.get('replay_oracle')?.stoppedAt).toEqual(NOW);
  });

  it('notes a set of the line whose station Work no longer has', async () => {
    const set = aSet(1);
    await memory.setRepository.add(set);
    memory.events.length = 0;
    const lineChanges = noteLineChanged();

    await lineChanges.stationsLeft(LineId.of('line_1'));
    expect(memory.sets.get('set_1')?.isAtGoneStation).toBe(false);

    let calls = 0;
    suppliers.lines.station = async (lineId, stationId) => {
      calls += 1;
      return calls === 1 ? null : { ...STATION_VIEW, lineId, stationId };
    };
    await lineChanges.stationsLeft(LineId.of('line_1'));
    expect(memory.sets.get('set_1')?.isAtGoneStation).toBe(false);

    suppliers.lines.station = async () => null;
    await lineChanges.stationsLeft(LineId.of('line_1'));
    await lineChanges.stationsLeft(LineId.of('line_1'));
    expect(memory.sets.get('set_1')?.isAtGoneStation).toBe(true);
    expect(memory.events).toHaveLength(1);
  });
});

type MeasuredUsageReceived = Extract<
  ReplayRunUsageReceived['usage'],
  { known: true }
>;

const usageOf = (
  runId: string,
  over: Partial<MeasuredUsageReceived> = {},
): ReplayRunUsageReceived => ({
  runId,
  usage: {
    known: true,
    ms: 60_000,
    steps: 12,
    errors: 1,
    changedLines: 4,
    harnessCost: 0.5,
    harnessCurrency: 'USD',
    tokens: { input: 10, output: 5, cacheRead: null, cacheWrite: null },
    metered: { calls: 0, inputTokens: 0, outputTokens: 0, cost: null },
    spent: { costs: [{ amount: 0.5, currency: 'USD' }], unpricedCalls: 0 },
    ...over,
  },
});

const endedOf = (runId: string) => ({
  runId,
  outcome: 'completed' as const,
  failure: null,
  stopped: false,
  askedAPerson: false,
  handsOver: false,
  next: 'ship',
  endedAt: CLOCK.now(),
});

const endingOf = (replays: ReplayRepository) =>
  new RecordReplayRunEnding(
    replays,
    new InMemoryReplayRunDecisions(),
    new FakeChangeReview(),
    TRANSACTION,
    CLOCK,
  );

describe('RecordReplayRunEnding and RecordReplayRunUsage', () => {
  it('record a replay run’s end and usage on its entry, counting what its tools cost, and wait for its verdict', async () => {
    await memory.replayRepository.add(aReplay({ count: 1 }));
    await dispatching().processDue();
    const run = memory.replays.get('replay_1')?.entries[0]?.run?.value ?? '';

    const recording = new RecordReplayRunUsage(
      memory.replayRepository,
      TRANSACTION,
      CLOCK,
    );
    await recording.usageRecorded(
      usageOf(run, {
        metered: {
          calls: 1,
          inputTokens: 400,
          outputTokens: 20,
          cost: { amount: 0.25, currency: 'USD' },
        },
        spent: {
          costs: [{ amount: 0.75, currency: 'USD' }],
          unpricedCalls: 0,
        },
      }),
    );
    await new RecordReplayRunEnding(
      memory.replayRepository,
      new InMemoryReplayRunDecisions(),
      new FakeChangeReview(),
      TRANSACTION,
      CLOCK,
    ).ended({
      runId: run,
      outcome: 'completed',
      failure: null,
      stopped: false,
      askedAPerson: false,
      handsOver: false,
      next: 'ship',
      endedAt: CLOCK.now(),
    });

    const replay = memory.replays.get('replay_1');
    expect(replay?.current).toBe('running');
    expect(replay?.entries[0]?.judging?.pending).toBe(true);
    expect(replay?.entries[0]?.ending).toBe('completed');
    expect(replay?.entries[0]?.totalCost).toEqual(Money.of(0.75, 'USD'));
    expect(replay?.entries[0]?.measures?.metered.cost).toEqual(
      Money.of(0.25, 'USD'),
    );
    expect(replay?.entries[0]?.tokens).toBe(15);
    expect(replay?.spent.amount).toBe(0.75);
  });

  it('keep the harness cost of a run in the budget where a tool call is unpriced, and count that call as unpriced', async () => {
    await memory.replayRepository.add(aReplay({ count: 1 }));
    await dispatching().processDue();
    const run = memory.replays.get('replay_1')?.entries[0]?.run?.value ?? '';

    await new RecordReplayRunUsage(
      memory.replayRepository,
      TRANSACTION,
      CLOCK,
    ).usageRecorded(
      usageOf(run, {
        metered: { calls: 1, inputTokens: 400, outputTokens: 20, cost: null },
        spent: { costs: [{ amount: 0.5, currency: 'USD' }], unpricedCalls: 1 },
      }),
    );

    const replay = memory.replays.get('replay_1');
    expect(replay?.entries[0]?.totalCost).toBeNull();
    expect(replay?.spent).toEqual(Money.of(0.5, 'USD'));
    expect(replay?.unpricedRuns).toBe(1);
  });

  it('keep what a run spent in the replay’s currency, and count what it spent in another as unpriced', async () => {
    await memory.replayRepository.add(aReplay({ count: 1 }));
    await dispatching().processDue();
    const run = memory.replays.get('replay_1')?.entries[0]?.run?.value ?? '';

    await new RecordReplayRunUsage(
      memory.replayRepository,
      TRANSACTION,
      CLOCK,
    ).usageRecorded(
      usageOf(run, {
        metered: {
          calls: 1,
          inputTokens: 400,
          outputTokens: 20,
          cost: { amount: 0.2, currency: 'EUR' },
        },
        spent: {
          costs: [
            { amount: 0.5, currency: 'USD' },
            { amount: 0.2, currency: 'EUR' },
          ],
          unpricedCalls: 0,
        },
      }),
    );

    const replay = memory.replays.get('replay_1');
    expect(replay?.entries[0]?.totalCost).toBeNull();
    expect(replay?.spent).toEqual(Money.of(0.5, 'USD'));
    expect(replay?.unpricedRuns).toBe(1);
  });

  it('record a run’s end on top of usage another delivery saved first, without handing the delivery back', async () => {
    await memory.replayRepository.add(aReplay({ count: 1 }));
    await dispatching().processDue();
    const run = memory.replays.get('replay_1')?.entries[0]?.run?.value ?? '';
    const repository = memory.replayRepository;
    const save = repository.save;
    const usage = new RecordReplayRunUsage(
      { ...repository, save },
      TRANSACTION,
      CLOCK,
    );
    let saves = 0;
    repository.save = async (replay) => {
      saves += 1;
      if (saves === 1) {
        await usage.usageRecorded(usageOf(run));
        throw new ReplayVersionConflictError(replay.id.value);
      }
      return save(replay);
    };

    await endingOf(repository).ended(endedOf(run));

    const replay = memory.replays.get('replay_1');
    expect(saves).toBe(2);
    expect(replay?.current).toBe('running');
    expect(replay?.entries[0]?.judging?.pending).toBe(true);
    expect(replay?.entries[0]?.ending).toBe('completed');
    expect(replay?.spent.amount).toBe(0.5);
  });

  it(`hand the delivery back to the outbox once the replay changed under them ${REPLAY_REVISION_ATTEMPTS} times in a row`, async () => {
    await memory.replayRepository.add(aReplay({ count: 1 }));
    await dispatching().processDue();
    const run = memory.replays.get('replay_1')?.entries[0]?.run?.value ?? '';
    const repository = memory.replayRepository;
    let saves = 0;
    repository.save = async (replay) => {
      saves += 1;
      throw new ReplayVersionConflictError(replay.id.value);
    };

    const pauses: number[] = [];
    const clock = {
      now: CLOCK.now,
      sleep: async (ms: number) => {
        pauses.push(ms);
      },
    };

    await expect(
      new RecordReplayRunUsage(repository, TRANSACTION, clock).usageRecorded(
        usageOf(run),
      ),
    ).rejects.toBeInstanceOf(ReplayVersionConflictError);
    expect(saves).toBe(REPLAY_REVISION_ATTEMPTS);
    expect(pauses).toHaveLength(REPLAY_REVISION_ATTEMPTS - 1);
    pauses.forEach((ms, index) => {
      expect(ms).toBeGreaterThanOrEqual(0);
      expect(ms).toBeLessThan((index + 1) * REPLAY_REVISION_PAUSE_MS);
    });
  });

  it('hand any other failure back to the outbox at once', async () => {
    await memory.replayRepository.add(aReplay({ count: 1 }));
    await dispatching().processDue();
    const run = memory.replays.get('replay_1')?.entries[0]?.run?.value ?? '';
    const repository = memory.replayRepository;
    let saves = 0;
    repository.save = async () => {
      saves += 1;
      throw new Error('the database is gone');
    };

    await expect(endingOf(repository).ended(endedOf(run))).rejects.toThrow(
      'the database is gone',
    );
    expect(saves).toBe(1);
  });

  it('pass over a run no replay handed out', async () => {
    await new RecordReplayRunEnding(
      memory.replayRepository,
      new InMemoryReplayRunDecisions(),
      new FakeChangeReview(),
      TRANSACTION,
      CLOCK,
    ).ended({
      runId: 'elsewhere',
      outcome: 'completed',
      failure: null,
      stopped: false,
      askedAPerson: false,
      handsOver: false,
      next: null,
      endedAt: CLOCK.now(),
    });

    expect(memory.replays.size).toBe(0);
  });
});

describe('RecordReplayRunUsage once runs record a run’s usage', () => {
  const recording = () =>
    new RecordReplayRunUsage(memory.replayRepository, TRANSACTION, CLOCK);

  const judged = (run: string) =>
    new RecordReplayVerdict(memory.replayRepository, TRANSACTION, CLOCK).judged(
      RunId.of(run),
      JudgeVerdict.of({
        claimResults: [true],
        claims: ['It drains the queue without dropping a job.'],
        passThreshold: 1,
        model: 'judge/model',
        reference: true,
        reasons: [],
        guidance: null,
      }),
    );

  const unknownUsageOf = (runId: string): ReplayRunUsageReceived => ({
    runId,
    usage: { known: false },
  });

  const ended = async (
    candidate = candidateOf('searched'),
    outcome: 'completed' | 'cancelled' = 'completed',
  ): Promise<string> => {
    await memory.candidateRepository.add(candidate);
    await memory.replayRepository.add(aReplay({ count: 1, candidate }));
    await dispatching().processDue();
    const run = memory.replays.get('replay_1')?.entries[0]?.run?.value ?? '';

    await endingOf(memory.replayRepository).ended({
      ...endedOf(run),
      outcome,
      next: outcome === 'completed' ? 'ship' : null,
    });

    return run;
  };

  it('finishes a replay whose checked run’s usage is unknown once it is judged, saying its change is unknown, and counting one unpriced run', async () => {
    const run = await ended(
      candidateOf('searched', 'candidate_checked', null, 'npm test'),
    );

    expect(memory.replays.get('replay_1')?.current).toBe('running');

    await recording().usageRecorded(unknownUsageOf(run));

    expect(memory.replays.get('replay_1')?.current).toBe('running');

    await judged(run);

    const replay = memory.replays.get('replay_1');
    expect(replay?.current).toBe('finished');
    expect(replay?.entries[0]?.measures?.changedLines).toBeNull();
    expect(replay?.entries[0]?.reasons.map((each) => each.code)).toEqual([
      'change-unknown',
      'judged',
    ]);
    expect(replay?.unpricedRuns).toBe(1);
    expect(replay?.spent).toEqual(Money.of(0, 'USD'));
  });

  it('counts a run once when its usage is announced again', async () => {
    const run = await ended();

    await recording().usageRecorded(usageOf(run));
    await recording().usageRecorded(usageOf(run));
    await judged(run);

    const replay = memory.replays.get('replay_1');
    expect(replay?.current).toBe('finished');
    expect(replay?.spent).toEqual(Money.of(0.5, 'USD'));
    expect(replay?.unpricedRuns).toBe(0);
  });

  it('keeps the slot of a cancelled run until its usage comes, then counts what it spent', async () => {
    const run = await ended(candidateOf('searched'), 'cancelled');

    expect(memory.replays.get('replay_1')?.occupying).toHaveLength(1);

    await recording().usageRecorded(usageOf(run));

    const replay = memory.replays.get('replay_1');
    expect(replay?.occupying).toEqual([]);
    expect(replay?.entries[0]?.ending).toBe('stopped');
    expect(replay?.spent).toEqual(Money.of(0.5, 'USD'));
  });
});

describe('HoldSetStartingPoints', () => {
  it('puts a starting point hold on the set’s runs, and releases it once its station or the set is gone', async () => {
    const set = aSet(2);
    await memory.setRepository.add(set);
    const startingPointHolds = new HoldSetStartingPoints(
      memory.setRepository,
      suppliers.holds,
    );

    await startingPointHolds.changed(set.id);
    expect(suppliers.holds.held.get('replay-set:set_1')).toEqual([
      'original_0',
      'original_1',
    ]);

    await memory.setRepository.save(set.stationLeft(later(1)));
    await startingPointHolds.changed(set.id);
    expect(suppliers.holds.held.has('replay-set:set_1')).toBe(false);

    await startingPointHolds.changed(set.id);
    await memory.setRepository.save(present(memory.sets.get('set_1')).delete());
    await startingPointHolds.changed(set.id);
    expect(suppliers.holds.held.has('replay-set:set_1')).toBe(false);
  });
});

describe('DeleteReplays', () => {
  const deleting = () =>
    new DeleteReplays(
      memory.setRepository,
      memory.whileRunsStart(),
      memory.candidateRepository,
      memory.calibrationRepository,
      TRANSACTION,
    );

  it('deletes the sets and candidates of a deleted team, leaving its replays to their sets', async () => {
    const set = aSet(2);
    await memory.setRepository.add(set);
    await memory.replayRepository.add(aReplay({ count: 2 }));
    memory.events.length = 0;

    await deleting().setsOfTeam(set.teamId);
    await deleting().candidatesOfTeam(set.teamId);

    expect(memory.events.map((each) => each.kind)).toEqual([
      'replay-set.deleted',
    ]);
    expect(memory.sets.size).toBe(0);
    expect(memory.candidates.size).toBe(0);
    expect(memory.replays.size).toBe(1);
  });

  it('deletes the replays of a deleted set, stopping one in progress through its own event', async () => {
    const set = aSet(2);
    await memory.setRepository.add(set);
    await memory.replayRepository.add(aReplay({ count: 2 }));
    await dispatching().processDue();
    memory.events.length = 0;

    await deleting().replaysOfSet(set.id);
    await deleting().replaysOfSet(set.id);

    expect(memory.events.map((each) => each.kind)).toEqual([
      'replay.deleted',
      'replay.ended',
      'replay.let-go-of-set',
    ]);
    expect(memory.replays.size).toBe(0);
  });

  it('deletes the replay calibrations of a deleted set', async () => {
    const set = aSet(2);
    await memory.calibrationRepository.add(
      StationCalibration.measured({
        station: STATION,
        setId: set.id,
        fingerprint: FINGERPRINT,
        rubricVersion: null,
        replayId: ReplayId.of('replay_1'),
        figures: figuresOf({
          runs: 4,
          succeeded: 4,
          pairedTasks: 2,
          uncorrectedTasks: 2,
          discordantTasks: 0,
        }),
        at: NOW,
      }),
    );

    await deleting().calibrationsOfSet(set.id);

    expect(memory.calibrations.size).toBe(0);
  });
});

describe('CancelReplayRuns', () => {
  it('cancels the runs of a stopped replay, and the queued runs of a replay that reached its ceiling', async () => {
    const cancelling = new CancelReplayRuns(suppliers.dispatch);

    await cancelling.stopped(
      new ReplayStopped(
        ReplayId.of('replay_1'),
        WorkspaceId.of('ws_1'),
        TeamId.of('team_1'),
        [RunId.of('run_1')],
      ),
    );
    await cancelling.ceilingReached([RunId.of('run_2')]);

    expect(suppliers.dispatch.cancelled).toEqual([
      { run: 'run_1', leaveRunAsIs: false },
    ]);
    expect(suppliers.dispatch.cancelledQueued).toEqual(['run_2']);
  });
});

describe('DeleteReplayRunDecisions', () => {
  const owner = {
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
  };
  const decidedIn = (run: string, replay: string) =>
    ReplayRunDecision.decidedToQueue(RunId.of(run), {
      ...owner,
      replayId: ReplayId.of(replay),
    });

  it('deletes the decisions of a deleted replay only, and stops no run itself', async () => {
    const decisions = new InMemoryReplayRunDecisions();
    await decisions.add(decidedIn('run_1', 'replay_1'));
    await decisions.add(decidedIn('run_2', 'replay_2'));

    await new DeleteReplayRunDecisions(decisions, TRANSACTION).ofReplay(
      ReplayId.of('replay_1'),
    );

    expect(suppliers.dispatch.cancelled).toEqual([]);
    expect([...decisions.decisions.keys()]).toEqual(['run_2']);
  });

  it('purges the decisions a stopped process left for deleted replays, and keeps recent ones and those of kept replays (R7-04)', async () => {
    const decisions = new InMemoryReplayRunDecisions();
    const cutoff = new Date('2026-11-07T11:00:00.000Z');
    decisions.deletedReplays.add('replay_gone');
    decisions.now = new Date(cutoff.getTime() - 1);
    for (let each = 0; each < 150; each += 1) {
      await decisions.add(decidedIn(`run_gone_${each}`, 'replay_gone'));
    }
    await decisions.add(decidedIn('run_kept', 'replay_kept'));
    decisions.now = new Date(cutoff.getTime() + 1);
    await decisions.add(decidedIn('run_recent', 'replay_gone'));

    await new DeleteReplayRunDecisions(decisions, TRANSACTION).ofDeletedReplays(
      cutoff,
    );

    expect([...decisions.decisions.keys()].sort()).toEqual([
      'run_kept',
      'run_recent',
    ]);
  });

  it('skips a decision deleted meanwhile, and deletes one changed meanwhile, so a redelivery finishes without an error', async () => {
    const decisions = new InMemoryReplayRunDecisions();
    await decisions.add(decidedIn('run_1', 'replay_1'));
    await decisions.add(decidedIn('run_2', 'replay_1'));
    const loaded = await decisions.ofReplay(ReplayId.of('replay_1'));
    decisions.ofReplay = async () => loaded;
    const [gone, changed] = loaded;
    await decisions.save(gone.delete());
    await decisions.save(changed.cancelled());

    await new DeleteReplayRunDecisions(decisions, TRANSACTION).ofReplay(
      ReplayId.of('replay_1'),
    );

    expect([...decisions.decisions.keys()]).toEqual([]);
  });
});

describe('scoring a replayed task', () => {
  const JUDGED = 'candidate_judged';
  let changes: FakeChangeReview;
  let insights: FakeInsights;
  let changeJudgings: InMemoryChangeJudgings;

  const ending = () =>
    new RecordReplayRunEnding(
      memory.replayRepository,
      new InMemoryReplayRunDecisions(),
      changes,
      TRANSACTION,
      CLOCK,
    );
  const reviewing = () =>
    new RecordReplayChangeReview(
      memory.replayRepository,
      changes,
      TRANSACTION,
      CLOCK,
    );
  const requestingJudging = () =>
    new RequestReplayJudging(
      memory.replayRepository,
      memory.candidateRepository,
      memory.setRepository,
      changeJudgingRequestsFor(changeJudgings),
      TRANSACTION,
      CLOCK,
    );
  const judging = () =>
    new RecordReplayVerdict(memory.replayRepository, TRANSACTION, CLOCK);

  const completed = (runId: string) =>
    ending().ended({
      runId,
      outcome: 'completed',
      failure: null,
      stopped: false,
      askedAPerson: false,
      handsOver: false,
      next: 'ship',
      endedAt: CLOCK.now(),
    });

  const started = async (
    candidate = JUDGED,
    set: ReplaySet | null = aSet(1),
  ): Promise<string> => {
    const replay = aReplay({
      count: 1,
      candidate: candidateOf('searched', candidate, JUDGE),
    }).reserving(slots(1), () => RunId.of('replay_run_0'), new Date());
    await memory.candidateRepository.add(
      candidateOf('searched', JUDGED, JUDGE),
    );
    if (set) {
      await memory.setRepository.add(set);
    }
    await memory.replayRepository.add(replay);
    memory.events.length = 0;
    return 'replay_run_0';
  };

  const entry = () => memory.replays.get('replay_1')?.entries[0];

  beforeEach(() => {
    changes = new FakeChangeReview();
    insights = new FakeInsights();
    changeJudgings = new InMemoryChangeJudgings();
  });

  it('reads its change’s checks from Change Review when its run ends, and again as they move', async () => {
    const run = await started();
    changes.stacks.set(run, [
      {
        repository: 'api',
        state: 'checking',
        skip: null,
        failedAt: [],
        spent: ModelSpent.of([], 0),
      },
    ]);

    await completed(run);
    expect(entry()?.checks?.state).toBe('checking');

    changes.stacks.set(run, [
      {
        repository: 'api',
        state: 'failed',
        skip: null,
        failedAt: ['the whole change'],
        spent: ModelSpent.of([], 0),
      },
    ]);
    await reviewing().reviewed(run);

    expect(entry()?.checks?.failedAt).toEqual(['the whole change']);
  });

  it('requests the judge to compare the run with the change people accepted for the original', async () => {
    const run = await started();

    await completed(run);
    const wanted = memory.events.find(
      (each): each is ReplayJudgingRequested =>
        each.kind === 'replay.judging-requested',
    );
    if (!wanted) {
      throw new Error('no judging was wanted');
    }
    await requestingJudging().requested(wanted);

    const [judging] = [...changeJudgings.stored.values()];
    expect(changeJudgings.stored.size).toBe(1);
    expect(judging.runId).toEqual(RunId.of(run));
    expect(judging.workspaceId).toEqual(STATION.workspaceId);
    expect(judging.teamId).toEqual(STATION.teamId);
    expect(judging.criteria.equals(JUDGE)).toBe(true);
    expect(judging.reference).toEqual(RunId.of('accepted_original_0'));
  });

  describe('marking the pattern claim of its search', () => {
    const CLAIM = 'The run does the work without the mistake people corrected.';
    const marked = (met: boolean) =>
      JudgeVerdict.of({
        reference: true,
        claimResults: [met],
        claims: [CLAIM],
        passThreshold: 1,
        model: 'judge/model',
        reasons: [],
        guidance: null,
      });
    const judgedWith = async (claimMarks: ClaimMarks, set = aSet(1)) => {
      await memory.candidateRepository.add(
        candidateOf('searched', JUDGED, JUDGE),
      );
      await memory.setRepository.add(set);
      await memory.replayRepository.add(
        aReplay({
          count: 1,
          candidate: candidateOf('searched', JUDGED, JUDGE),
          searchId: SEARCH_ID,
          patternClaim: CLAIM,
          claimMarks,
        }).reserving(slots(1), () => RunId.of('replay_run_0'), new Date()),
      );
      memory.events.length = 0;

      await completed('replay_run_0');
      await requestingJudging().requested(
        present(
          memory.events.find(
            (each): each is ReplayJudgingRequested =>
              each.kind === 'replay.judging-requested',
          ),
        ),
      );

      return [...changeJudgings.stored.values()].map((each) => [
        each.attempt,
        each.criteria.claims.length,
      ]);
    };

    it('has the judge mark it once beside judging the run, two sessions in all, and reads the run on that mark (R11-P1-78)', async () => {
      expect(await judgedWith(ONE_CLAIM_MARK)).toEqual([
        [1, JUDGE.claims.length],
        [3, 1],
      ]);

      await judging().changeJudged(3, RunId.of('replay_run_0'), marked(false));
      expect(entry()?.claimMarking).toBe(false);
      expect(entry()?.claimShown).toBe(true);
    });

    it('waits for the mark of a run whose judging failed, and reads the run on it', async () => {
      await judgedWith(ONE_CLAIM_MARK);

      const run = RunId.of('replay_run_0');

      await judging().changeJudgingFailed(1, run, 'ungrounded');
      expect(entry()?.claimMarking).toBe(true);
      await judging().changeJudged(3, run, marked(false));

      expect(entry()?.claimMarking).toBe(false);
      expect(entry()?.succeeded).toBeNull();
      expect(entry()?.claimShown).toBe(true);
    });

    it('waits for no mark of a run the judge is asked nothing about', async () => {
      expect(await judgedWith(ONE_CLAIM_MARK, aSet(0))).toEqual([]);
      expect(entry()?.claimMarking).toBe(false);
      expect(entry()?.claimShown).toBeNull();
      expect(entry()?.judging?.unjudged).toBe('no-reference');
    });

    it('still waits for the judge when the request is heard again after the candidate is gone', async () => {
      await judgedWith(ONE_CLAIM_MARK);

      const wanted = present(
        memory.events.find(
          (each): each is ReplayJudgingRequested =>
            each.kind === 'replay.judging-requested',
        ),
      );

      memory.candidates.clear();
      await requestingJudging().requested(wanted);
      expect(entry()?.judging?.pending).toBe(true);
      expect(entry()?.claimMarking).toBe(true);
    });

    it('waits for no judging that its ceiling stopped before a session was asked for, once the candidate is gone', async () => {
      await judgedWith(ONE_CLAIM_MARK);

      const wanted = present(
        memory.events.find(
          (each): each is ReplayJudgingRequested =>
            each.kind === 'replay.judging-requested',
        ),
      );

      for (const [key, each] of changeJudgings.stored) {
        changeJudgings.stored.set(key, each.stoppedBeforeJudging(NOW));
      }
      memory.candidates.clear();
      await requestingJudging().requested(wanted);
      expect(entry()?.judging?.pending).toBe(false);
      expect(entry()?.claimMarking).toBe(false);
    });

    it('has the judge mark it twice on a search that asked two before R11-P1-78, and reads the run once both marks are in', async () => {
      expect(await judgedWith(TWO_CLAIM_MARKS)).toEqual([
        [1, JUDGE.claims.length],
        [3, 1],
        [4, 1],
      ]);

      await judging().changeJudged(3, RunId.of('replay_run_0'), marked(false));
      expect(entry()?.claimShown).toBeNull();
      await judging().changeJudgingFailed(
        4,
        RunId.of('replay_run_0'),
        'errored',
      );
      expect(entry()?.claimJudgings.map((each) => each.unjudged)).toEqual([
        null,
        'errored',
      ]);
      expect(entry()?.claimShown).toBeNull();
    });
  });

  it('judges every run of a search against the reference its set pinned, even after a later push', async () => {
    const pulled = new FakePulledChanges();
    pulled.pushed.set('accepted_original_0', ['cs_baseline']);
    insights.acceptedLater.set('original_0', 'accepted_original_0');
    const references = await acceptedChangesFor(insights, pulled).referencesOf([
      RunId.of('original_0'),
    ]);
    const pinned = aSet().refresh(
      {
        add: [
          {
            runId: RunId.of('original_0'),
            taskId: TaskId.of('task_0'),
            stationId: STATION.stationId,
            unreplayableReason: null,
            reason: null,
            endedAt: NOW,
          },
        ],
        remove: [],
        references,
      },
      NOW,
      SetUsers.none(),
    );
    const run = await started(JUDGED, pinned);
    await completed(run);
    const wanted = present(
      memory.events.find(
        (each): each is ReplayJudgingRequested =>
          each.kind === 'replay.judging-requested',
      ),
    );

    await requestingJudging().requested(wanted);
    pulled.pushed.set('accepted_original_0', ['cs_baseline', 'cs_fix']);
    await requestingJudging().requested(
      new ReplayJudgingRequested(
        wanted.replayId,
        wanted.workspaceId,
        wanted.candidateId,
        RunId.of('candidate_run_0'),
        wanted.original,
      ),
    );

    expect(
      [...changeJudgings.stored.values()].map((each) => [
        each.runId.value,
        each.reference.value,
        each.referenceStacks,
      ]),
    ).toEqual([
      [run, 'accepted_original_0', ['cs_baseline']],
      ['candidate_run_0', 'accepted_original_0', ['cs_baseline']],
    ]);
  });

  it('leaves a replayed task unjudged, with no reference, when its set no longer holds the original', async () => {
    const run = await started(JUDGED, null);

    await completed(run);
    await requestingJudging().requested(
      present(
        memory.events.find(
          (each): each is ReplayJudgingRequested =>
            each.kind === 'replay.judging-requested',
        ),
      ),
    );

    expect(changeJudgings.stored.size).toBe(0);
    expect(entry()?.judging?.unjudged).toBe('no-reference');
  });

  const checkFailed = (): StackStatus => ({
    repository: 'api',
    state: 'failed',
    skip: null,
    failedAt: ['the whole change'],
    spent: ModelSpent.of([], 0),
  });

  const dropsAJob = () =>
    JudgeVerdict.of({
      claimResults: [false],
      claims: ['It drains the queue without dropping a job.'],
      passThreshold: 1,
      model: 'judge/model',
      reference: true,
      reasons: [{ text: 'It drops a job.', steps: [2], hunks: [], claim: 0 }],
      guidance: null,
    });

  const conflictingOnce = (otherDelivery: () => Promise<void>) => {
    const repository = memory.replayRepository;
    const save = repository.save;
    let saves = 0;
    repository.save = async (replay) => {
      saves += 1;
      if (saves > 1) {
        return save(replay);
      }
      const ours = repository.save;
      repository.save = save;
      await otherDelivery();
      repository.save = ours;
      throw new ReplayVersionConflictError(replay.id.value);
    };
    return () => saves;
  };

  it('records a change review on top of a verdict another delivery saved first, and reads the run’s stacks again with it', async () => {
    const run = await started();
    await completed(run);
    changes.stacks.set(run, [checkFailed()]);
    let reads = 0;
    const stacksOf = changes.stacksOf.bind(changes);
    changes.stacksOf = (each) => {
      reads += 1;
      return stacksOf(each);
    };
    const saves = conflictingOnce(() =>
      judging().judged(RunId.of(run), dropsAJob()),
    );

    await reviewing().reviewed(run);

    expect(saves()).toBe(2);
    expect(reads).toBe(2);
    expect(entry()?.checks?.failedAt).toEqual(['the whole change']);
    expect(entry()?.verdict?.reference).toBe(true);
  });

  it('never puts a check back to running that ended while another delivery saved first', async () => {
    const run = await started();
    await completed(run);
    await judging().judged(RunId.of(run), dropsAJob());
    changes.stacks.set(run, [{ ...checkFailed(), state: 'checking' }]);
    conflictingOnce(async () => {
      changes.stacks.set(run, [checkFailed()]);
      await reviewing().reviewed(run);
    });

    await reviewing().reviewed(run);

    expect(entry()?.checks?.state).toBe('failed');
  });

  it('records the judge’s verdict on top of a change review another delivery saved first', async () => {
    const run = await started();
    await completed(run);
    changes.stacks.set(run, [checkFailed()]);
    const saves = conflictingOnce(() => reviewing().reviewed(run));

    await judging().judged(RunId.of(run), dropsAJob());

    expect(saves()).toBe(2);
    expect(entry()?.verdict?.reference).toBe(true);
    expect(entry()?.checks?.failedAt).toEqual(['the whole change']);
  });

  it('takes the judge’s verdict as the entry’s result', async () => {
    const run = await started();

    await completed(run);
    await judging().judged(
      RunId.of(run),
      JudgeVerdict.of({
        claimResults: [false],
        claims: ['It drains the queue without dropping a job.'],
        passThreshold: 1,
        model: 'judge/model',
        reference: true,
        reasons: [{ text: 'It drops a job.', steps: [2], hunks: [], claim: 0 }],
        guidance: 'Finish the jobs already taken before stopping.',
      }),
    );

    expect(entry()?.succeeded).toBe(false);
    expect(entry()?.verdict?.reference).toBe(true);
    expect(entry()?.verdict?.guidance).toBe(
      'Finish the jobs already taken before stopping.',
    );
    expect(entry()?.reasons).toEqual([
      {
        code: 'judge-failed',
        detail: 'It drops a job.',
        steps: [2],
        hunks: [],
      },
    ]);
  });

  it('records a judging that failed for good as unjudged', async () => {
    const run = await started();

    await completed(run);
    await judging().failed(RunId.of(run), 'request-failed');

    expect(entry()?.judging?.unjudged).toBe('request-failed');
    expect(entry()?.succeeded).toBeNull();
  });

  it('stops the replay once the judge model account has no credits, so the runs left spend nothing', async () => {
    const replay = aReplay({
      count: 2,
      candidate: candidateOf('searched', JUDGED, JUDGE),
    }).reserving(slots(1), () => RunId.of('replay_run_0'), new Date());
    await memory.candidateRepository.add(
      candidateOf('searched', JUDGED, JUDGE),
    );
    await memory.replayRepository.add(replay);

    await completed('replay_run_0');
    await judging().failed(RunId.of('replay_run_0'), 'insufficient-credits');

    expect(entry()?.judging?.unjudged).toBe('insufficient-credits');
    expect(memory.replays.get('replay_1')?.current).toBe('stopped');
    expect(memory.replays.get('replay_1')?.stoppedBecause).toBe(
      'insufficient-credits',
    );
  });

  it('keeps replaying after a judge request fails for another reason', async () => {
    const replay = aReplay({
      count: 2,
      candidate: candidateOf('searched', JUDGED, JUDGE),
    }).reserving(slots(1), () => RunId.of('replay_run_0'), new Date());
    await memory.candidateRepository.add(
      candidateOf('searched', JUDGED, JUDGE),
    );
    await memory.replayRepository.add(replay);

    await completed('replay_run_0');
    await judging().failed(RunId.of('replay_run_0'), 'request-failed');

    expect(memory.replays.get('replay_1')?.current).not.toBe('stopped');
  });
});

describe('probing a set', () => {
  let changes: FakeChangeReview;

  const PASSED = [
    {
      repository: 'api',
      state: 'passed' as const,
      skip: null,
      failedAt: [],
      spent: ModelSpent.of([], 0),
    },
  ];

  const calibrated = async () => {
    let next = 0;
    const reserved = aReplay({
      id: 'replay_calibration',
      count: 1,
      repeats: 2,
      calibration: true,
      candidate: candidateOf(
        'live',
        'candidate_calibration',
        JUDGE,
        'npm test',
      ),
    }).reserving(
      slots(2),
      () => RunId.of(`calibration_run_${next++}`),
      new Date(),
    );
    const finished = reserved.entries.reduce((built, entry) => {
      const run = present(entry.run);

      return built
        .confirm(run, FINGERPRINT, NOW)
        .recordRunEnd(run, endOf('completed'))
        .measure(run, measuresOf(1), later(61_000))
        .recordReview(run, ChangeChecks.of(PASSED), null, later(62_000))
        .recordVerdict(
          run,
          JudgeVerdict.of({
            claimResults: [true],
            claims: ['It drains the queue without dropping a job.'],
            passThreshold: 1,
            model: 'judge/model',
            reference: true,
            reasons: [],
            guidance: null,
          }),
          later(63_000),
        );
    }, reserved);

    await memory.replayRepository.add(finished);
  };

  const wanted = <T extends DomainEvent>(kind: string): T[] =>
    memory.events.filter((each): each is T => each.kind === kind);

  const entries = () => memory.replays.get('replay_calibration')?.entries ?? [];

  let changeJudgings: InMemoryChangeJudgings;

  beforeEach(() => {
    changes = new FakeChangeReview();
    changeJudgings = new InMemoryChangeJudgings();
  });

  const rejudging = () =>
    new RequestReplayRejudging(
      memory.replayRepository,
      changeJudgingRequestsFor(changeJudgings),
      new RecordReplayVerdict(memory.replayRepository, TRANSACTION, CLOCK),
    );

  const judgedOnceEach = async (runs: readonly string[]) => {
    for (const run of runs) {
      await judgedOnce(changeJudgings, {
        run: RunId.of(run),
        workspaceId: STATION.workspaceId,
        teamId: STATION.teamId,
        criteria: JUDGE,
      });
    }
  };

  const rechecking = () =>
    new RequestReplayRecheck(
      changes,
      new RecordReplayChangeReview(
        memory.replayRepository,
        changes,
        TRANSACTION,
        CLOCK,
      ),
    );

  it('requests a second judging of each judged run once the calibration finishes', async () => {
    await calibrated();
    await judgedOnceEach(['calibration_run_0', 'calibration_run_1']);

    for (const event of wanted<ReplayRejudgingRequested>(
      'replay.rejudging-requested',
    )) {
      await rejudging().requested(event);
    }

    expect(memory.replays.get('replay_calibration')?.current).toBe('finished');
    expect(
      [...changeJudgings.stored.values()]
        .filter((each) => each.attempt === 2)
        .map((each) => [each.runId.value, each.judgedBy]),
    ).toEqual(
      ['calibration_run_0', 'calibration_run_1'].map((run) => [
        run,
        memory.replays.get('replay_calibration')?.judgedBy,
      ]),
    );
    expect(entries().map((each) => each.secondJudging?.pending)).toEqual([
      true,
      true,
    ]);
  });

  it('says a second judging of a run never judged, and records it as unjudged on its own', async () => {
    await calibrated();

    const [first] = wanted<ReplayRejudgingRequested>(
      'replay.rejudging-requested',
    );
    await rejudging().requested(first);

    expect(entries()[0]?.secondJudging?.unjudged).toBe('errored');
    expect(entries()[1]?.secondJudging?.pending).toBe(true);
  });

  it('records the second verdict beside the first, and a second judging that failed', async () => {
    await calibrated();
    const judging = new RecordReplayVerdict(
      memory.replayRepository,
      TRANSACTION,
      CLOCK,
    );

    await judging.rejudged(
      RunId.of('calibration_run_0'),
      JudgeVerdict.of({
        claimResults: [false],
        claims: ['It drains the queue without dropping a job.'],
        passThreshold: 1,
        model: 'judge/model',
        reference: true,
        reasons: [],
        guidance: null,
      }),
    );
    await judging.rejudgingFailed(
      RunId.of('calibration_run_1'),
      'request-failed',
    );

    const replay = memory.replays.get('replay_calibration');

    expect(entries().map((each) => each.judgeAgreed)).toEqual([false, null]);
    expect(entries()[1]?.secondJudging?.unjudged).toBe('request-failed');
    expect(entries()[0]?.succeeded).toBe(true);
    expect(replay?.spent.amount).toBeCloseTo(2);
    expect(replay?.charged.amount).toBeCloseTo(2);
  });

  it('requests Change Review to check each stack of each checked run again, one at a time, and reads what it found', async () => {
    await calibrated();
    for (const event of wanted<ReplayRecheckRequested>(
      'replay.recheck-requested',
    )) {
      await rechecking().requested(event);
    }
    changes.rechecks.set('calibration_run_1', [
      { ...PASSED[0], state: 'failed' },
    ]);
    await new RecordReplayChangeReview(
      memory.replayRepository,
      changes,
      TRANSACTION,
      CLOCK,
    ).rechecked('calibration_run_1');

    expect(changes.recheckRequests).toEqual([
      'calibration_run_0#stack_1',
      'calibration_run_1#stack_1',
    ]);
    expect(entries().map((each) => each.recheck?.state)).toEqual([
      'checking',
      'failed',
    ]);
    expect(entries().map((each) => each.checksFlipped)).toEqual([null, true]);
  });

  it('notes, on its own, a run Change Review had nothing to check again in', async () => {
    await calibrated();
    changes.recheckableStacks = [];

    const [first] = wanted<ReplayRecheckRequested>('replay.recheck-requested');
    await rechecking().requested(first);

    expect(entries()[0]?.recheck?.state).toBe('absent');
    expect(entries()[0]?.checksFlipped).toBeNull();
  });
});
