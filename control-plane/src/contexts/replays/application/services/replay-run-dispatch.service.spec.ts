import type {
  QueuedRunCancellation,
  ReplayTrialRun,
  RunEnqueueing,
  RunStatus,
  RunsPort,
} from '@replays/application/ports/runs.port';
import type {
  StationTrialsPort,
  TrialOrdering,
  TrialRequest,
} from '@replays/application/ports/station-trials.port';
import { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
import type { CorrectedAtTheirAsk } from '@replays/application/services/corrected-at-their-ask.service';
import { DeleteReplayRunDecisions } from '@replays/application/services/delete-replay-run-decisions.service';
import {
  ReplayRunDispatch,
  type ReplayRunOrder,
} from '@replays/application/services/replay-run-dispatch.service';
import {
  InMemoryReplayRunDecisions,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { ReplayRunDecision } from '@replays/domain/aggregates/replay-run-decision.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayDeleted } from '@replays/domain/events/replay-deleted.event';
import { ReplayRunDecisionVersionConflictError } from '@replays/domain/exceptions/replay-run-decision-version-conflict.error';
import type { OracleAnswer } from '@replays/domain/services/oracle-answer';
import { MovesOnWords } from '@replays/domain/value-objects/moves-on-words.vo';
import { PlannedMemorySets } from '@replays/domain/value-objects/planned-memory-sets.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaysRequester } from '@replays/domain/value-objects/replays-requester.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const RUN = RunId.of('run_trial');
const FINGERPRINT = StationFingerprint.of('f'.repeat(64));

const OWNER = {
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  replayId: ReplayId.of('replay_1'),
};

const ORDER: ReplayRunOrder = {
  run: RUN,
  owner: OWNER,
  original: RunId.of('run_original'),
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_1'),
  block: StationBlock.of({ key: 'build', name: 'Build', kind: 'work' }),
  line: null,
  memories: PlannedMemorySets.none(),
  answer: null,
};

const ORDERED: TrialOrdering = {
  ordered: true,
  trial: {
    fingerprint: FINGERPRINT,
    movesOnAfter: MovesOnWords.of(['Ship', 'done']),
  },
};

class FakeTrials implements StationTrialsPort {
  ordering: TrialOrdering = ORDERED;
  readonly requests: TrialRequest[] = [];
  readonly withdrawn: string[] = [];
  onOrder: () => Promise<void> = async () => {};

  readonly answered = new Map<string, readonly OracleAnswer[]>();

  answers = async (run: RunId) => this.answered.get(run.value) ?? [];

  order = async (request: TrialRequest) => {
    this.requests.push(request);
    await this.onOrder();
    return this.ordering;
  };

  withdraw = async (run: RunId) => {
    this.withdrawn.push(run.value);
  };
}

class FakeRuns implements RunsPort {
  readonly enqueued: ReplayTrialRun[] = [];
  readonly cancelled: string[] = [];
  readonly known = new Set<string>();
  readonly queuedRuns = new Set<string>();
  enqueueing: RunEnqueueing = { outcome: 'enqueued' };
  queued: QueuedRunCancellation = { outcome: 'cancelled', started: false };
  onEnqueue: () => Promise<void> = async () => {};

  enqueueTrial = async (run: ReplayTrialRun) => {
    this.enqueued.push(run);
    if (this.enqueueing.outcome === 'enqueued') {
      this.known.add(run.run.value);
      this.queuedRuns.add(run.run.value);
    }
    await this.onEnqueue();
    return this.enqueueing;
  };

  enqueueSearch = async () => this.enqueueing;

  cancel = async (run: RunId) => {
    this.cancelled.push(run.value);
    this.queuedRuns.delete(run.value);
    return { known: this.known.has(run.value) };
  };

  cancelIfQueued = async (run: RunId) => {
    if (!this.known.has(run.value)) {
      return { outcome: 'unknown' } as const;
    }
    if (this.queued.outcome === 'cancelled') {
      this.queuedRuns.delete(run.value);
    }
    return this.queued;
  };

  waitsOf = async () => [];

  statuses = async (runs: readonly RunId[]): Promise<RunStatus[]> =>
    runs
      .filter((each) => this.known.has(each.value))
      .map((each) => ({
        run: each,
        requester: ReplaysRequester.replayOf(each),
        state: 'queued',
        askedAPerson: false,
        started: false,
        queuedAt: new Date(0),
        endedAt: null,
      }));

  leasedBy = async () => null;

  agentProblem = () => null;
}

let decisions: InMemoryReplayRunDecisions;
let trials: FakeTrials;
let runs: FakeRuns;
let dispatch: ReplayRunDispatch;
let replayKept: boolean;
let correctedAtItsAsk: boolean;

beforeEach(() => {
  decisions = new InMemoryReplayRunDecisions();
  trials = new FakeTrials();
  runs = new FakeRuns();
  replayKept = true;
  correctedAtItsAsk = false;
  dispatch = new ReplayRunDispatch(
    decisions,
    { find: async () => (replayKept ? partial<Replay>({}) : null) },
    trials,
    runs,
    partial<CorrectedAtTheirAsk>({ is: async () => correctedAtItsAsk }),
  );
});

describe('ReplayRunDispatch', () => {
  it('asks Work to replay an original only up to its first ask when a reply to that ask corrected it (R10-18)', async () => {
    await dispatch.dispatch(ORDER);
    correctedAtItsAsk = true;
    await dispatch.dispatch({ ...ORDER, run: RunId.of('run_other') });

    expect(trials.requests.map((each) => each.upToItsAsk)).toEqual([
      false,
      true,
    ]);
  });

  it('orders the trial from Work and enqueues it as an isolated replay run', async () => {
    expect(await dispatch.dispatch(ORDER)).toEqual({
      queued: true,
      fingerprint: FINGERPRINT,
    });

    const { owner, ...asked } = ORDER;

    expect(trials.requests).toEqual([
      { ...asked, workspaceId: owner.workspaceId, upToItsAsk: false },
    ]);
    expect(runs.enqueued).toEqual([{ run: RUN, trial: ORDERED.trial }]);
    expect((await decisions.find(RUN))?.trial?.movesOnAfter.words).toEqual([
      'ship',
      'done',
    ]);
  });

  it('records why Work cannot try the run, and enqueues nothing', async () => {
    trials.ordering = {
      ordered: false,
      unreplayableReason: 'archive-gone',
    };

    expect(await dispatch.dispatch(ORDER)).toEqual({
      queued: false,
      unreplayableReason: 'archive-gone',
    });
    expect(runs.enqueued).toEqual([]);
    expect((await decisions.find(RUN))?.decided).toBe('unreplayable');
  });

  it('withdraws the trial when the run cannot be enqueued', async () => {
    runs.enqueueing = { outcome: 'refused' };

    expect(await dispatch.dispatch(ORDER)).toEqual({
      queued: false,
      unreplayableReason: 'cannot-start',
    });
    expect(trials.withdrawn).toEqual([RUN.value]);
  });

  it('keeps no decision and queues nothing for a replay deleted before the dispatch (R5-07)', async () => {
    replayKept = false;

    expect(await dispatch.dispatch(ORDER)).toEqual({
      queued: false,
      unreplayableReason: 'cancelled',
    });
    expect(await decisions.find(RUN)).toBeNull();
    expect(trials.requests).toEqual([]);
  });

  it('adds no decision at all, not even for a moment, for a replay deleted before the dispatch (R7-04)', async () => {
    replayKept = false;
    const added: string[] = [];
    const add = decisions.add;
    decisions.add = async (decision) => {
      added.push(decision.runId.value);
      await add(decision);
    };

    await dispatch.dispatch(ORDER);
    await dispatch.cancel(RUN, OWNER, false);

    expect(added).toEqual([]);
    expect(runs.queuedRuns).toEqual(new Set());
  });

  it('removes a decision a stopped process left for a deleted replay when the run comes up again (R7-04)', async () => {
    await decisions.add(ReplayRunDecision.decidedToQueue(RUN, OWNER));
    replayKept = false;

    expect(await dispatch.cancel(RUN, OWNER, false)).toEqual({
      wasQueued: false,
    });
    expect(await decisions.find(RUN)).toBeNull();
  });

  it('queues nothing once a cancel decided the run first', async () => {
    await decisions.add(ReplayRunDecision.decidedToCancel(RUN, OWNER));

    expect(await dispatch.dispatch(ORDER)).toEqual({
      queued: false,
      unreplayableReason: 'cancelled',
    });
    expect(trials.requests).toEqual([]);
  });

  it('cancels the run it enqueued when a cancel decided the run meanwhile', async () => {
    runs.onEnqueue = async () => {
      await dispatch.cancel(RUN, OWNER, false);
    };

    expect(await dispatch.dispatch(ORDER)).toEqual({
      queued: false,
      unreplayableReason: 'cancelled',
    });
    expect(runs.cancelled).toContain(RUN.value);
  });

  it('withdraws the trial when a cancel decided the run before it was enqueued', async () => {
    trials.onOrder = async () => {
      await dispatch.cancel(RUN, OWNER, false);
    };

    expect(await dispatch.dispatch(ORDER)).toEqual({
      queued: false,
      unreplayableReason: 'cancelled',
    });
    expect(runs.enqueued).toEqual([]);
    expect(new Set(trials.withdrawn)).toEqual(new Set([RUN.value]));
  });

  describe('a replay deleted while its run is dispatched (R6-01)', () => {
    const stoppingRuns = async () => {
      await new CancelReplayRuns(dispatch).stopped(
        new ReplayDeleted(OWNER.replayId, OWNER.workspaceId, OWNER.teamId, [
          RUN,
        ]),
      );
    };
    const deletingDecisions = async () => {
      await new DeleteReplayRunDecisions(decisions, TRANSACTION).ofReplay(
        OWNER.replayId,
      );
    };
    const deletions = {
      'stopping its runs, then deleting its decisions': async () => {
        replayKept = false;
        await stoppingRuns();
        await deletingDecisions();
      },
      'deleting its decisions, then stopping its runs': async () => {
        replayKept = false;
        await deletingDecisions();
        await stoppingRuns();
      },
      'deleting its decisions only': async () => {
        replayKept = false;
        await deletingDecisions();
      },
    };
    const moments = {
      'before its trial is ordered': (deleting: () => Promise<void>) => {
        trials.onOrder = deleting;
      },
      'between its claim and its enqueue': (deleting: () => Promise<void>) => {
        runs.onEnqueue = async () => {
          runs.queuedRuns.delete(RUN.value);
          runs.known.delete(RUN.value);
          await deleting();
          runs.known.add(RUN.value);
          runs.queuedRuns.add(RUN.value);
        };
      },
      'between its enqueue and the re-check': (
        deleting: () => Promise<void>,
      ) => {
        runs.onEnqueue = deleting;
      },
    };

    for (const [moment, at] of Object.entries(moments)) {
      for (const [deletion, deleting] of Object.entries(deletions)) {
        it(`leaves no run queued and no decision, and throws nothing, when ${deletion} comes ${moment}`, async () => {
          at(deleting);

          expect(await dispatch.dispatch(ORDER)).toEqual({
            queued: false,
            unreplayableReason: 'cancelled',
          });
          expect(runs.queuedRuns).toEqual(new Set());
          expect(await decisions.find(RUN)).toBeNull();
        });
      }
    }

    it('stops a run an earlier dispatch queued when the replay is deleted while the next try decides', async () => {
      runs.onEnqueue = async () => {
        throw new Error('the process stopped');
      };
      await expect(dispatch.dispatch(ORDER)).rejects.toThrow(
        'the process stopped',
      );

      const { find } = decisions;

      decisions.find = async (run) => {
        const found = await find(run);
        replayKept = false;
        return found;
      };

      expect(await dispatch.dispatch(ORDER)).toEqual({
        queued: false,
        unreplayableReason: 'cancelled',
      });
      expect(runs.queuedRuns).toEqual(new Set());
      expect(runs.enqueued).toHaveLength(1);
    });

    it('withdraws the trial it ordered once its decision is gone', async () => {
      trials.onOrder = deletingDecisions;

      await dispatch.dispatch(ORDER);

      expect(trials.withdrawn).toEqual([RUN.value]);
      expect(runs.enqueued).toEqual([]);
    });

    it('stops a run an earlier dispatch queued when the replay is gone at the next try', async () => {
      runs.onEnqueue = async () => {
        throw new Error('the process stopped');
      };
      await expect(dispatch.dispatch(ORDER)).rejects.toThrow(
        'the process stopped',
      );
      runs.onEnqueue = async () => {};
      replayKept = false;

      expect(await dispatch.dispatch(ORDER)).toEqual({
        queued: false,
        unreplayableReason: 'cancelled',
      });
      expect(runs.queuedRuns).toEqual(new Set());
      expect(await decisions.find(RUN)).toBeNull();
    });
  });

  describe('cancel', () => {
    it('never queues a run nobody decided yet', async () => {
      expect(await dispatch.cancel(RUN, OWNER, false)).toEqual({
        wasQueued: false,
      });
      expect((await decisions.find(RUN))?.decided).toBe('cancelled');
    });

    it('stops a queued run and confirms it with its config', async () => {
      await dispatch.dispatch(ORDER);

      expect(await dispatch.cancel(RUN, OWNER, false)).toEqual({
        wasQueued: true,
        fingerprint: FINGERPRINT,
      });
      expect((await decisions.find(RUN))?.decided).toBe('cancelled');
    });

    it('stops a run a runner already claimed, so it spends no more', async () => {
      await dispatch.dispatch(ORDER);
      runs.queued = { outcome: 'claimed' };

      expect(await dispatch.cancel(RUN, OWNER, false)).toEqual({
        wasQueued: true,
        fingerprint: FINGERPRINT,
      });
      expect(runs.cancelled).toEqual([RUN.value]);
      expect(trials.withdrawn).toEqual([]);
    });

    it('stops a run though its decision changed meanwhile, and hands on any other failure', async () => {
      await dispatch.dispatch(ORDER);

      const { save } = decisions;

      decisions.save = async (decision) => {
        decisions.save = save;
        throw new ReplayRunDecisionVersionConflictError(decision.runId);
      };
      expect(await dispatch.cancel(RUN, OWNER, false)).toMatchObject({
        wasQueued: true,
      });
      expect(runs.queuedRuns).toEqual(new Set());

      const other = RunId.of('run_other');

      await dispatch.dispatch({ ...ORDER, run: other });
      decisions.save = async () => {
        throw new Error('the database is gone');
      };
      await expect(dispatch.cancel(other, OWNER, false)).rejects.toThrow(
        'the database is gone',
      );
    });

    it('tells a run at the next try when an error came after its decision was cancelled, and never one it is to leave as it is', async () => {
      await dispatch.dispatch(ORDER);

      const { cancelIfQueued } = runs;

      runs.cancelIfQueued = async () => {
        runs.cancelIfQueued = cancelIfQueued;
        throw new Error('the database is busy');
      };
      await expect(dispatch.cancel(RUN, OWNER, false)).rejects.toThrow(
        'the database is busy',
      );
      expect((await decisions.find(RUN))?.decided).toBe('cancelled');

      await dispatch.cancel(RUN, OWNER, true);
      expect(runs.queuedRuns).toEqual(new Set([RUN.value]));

      expect(await dispatch.cancel(RUN, OWNER, false)).toEqual({
        wasQueued: false,
      });
      expect(runs.queuedRuns).toEqual(new Set());
    });

    it('leaves a run as it is when asked to, and confirms it', async () => {
      await dispatch.dispatch(ORDER);

      expect(await dispatch.cancel(RUN, OWNER, true)).toEqual({
        wasQueued: true,
        fingerprint: FINGERPRINT,
      });
      expect(runs.cancelled).toEqual([]);
      expect((await decisions.find(RUN))?.mayQueue).toBe(true);
    });

    it('cancels a decision whose run was never created', async () => {
      await decisions.add(ReplayRunDecision.decidedToQueue(RUN, OWNER));

      expect(await dispatch.cancel(RUN, OWNER, true)).toEqual({
        wasQueued: false,
      });
      expect((await decisions.find(RUN))?.decided).toBe('cancelled');
      expect(trials.withdrawn).toEqual([RUN.value]);
    });

    it('stops the run of a deleted replay even when asked to leave it, and keeps no decision', async () => {
      await dispatch.dispatch(ORDER);
      replayKept = false;

      expect(await dispatch.cancel(RUN, OWNER, true)).toEqual({
        wasQueued: false,
      });
      expect(runs.queuedRuns).toEqual(new Set());
      expect(await decisions.find(RUN)).toBeNull();
    });

    it('writes no decision for a run of a deleted replay', async () => {
      replayKept = false;

      expect(await dispatch.cancel(RUN, OWNER, false)).toEqual({
        wasQueued: false,
      });
      expect(await decisions.find(RUN)).toBeNull();
      expect(trials.withdrawn).toEqual([RUN.value]);
    });

    it('withdraws a trial Work stored when the run was never enqueued', async () => {
      runs.onEnqueue = async () => {
        throw new Error('the process stopped');
      };
      await expect(dispatch.dispatch(ORDER)).rejects.toThrow(
        'the process stopped',
      );
      runs.known.clear();

      expect(await dispatch.cancel(RUN, OWNER, false)).toEqual({
        wasQueued: false,
      });
      expect(trials.withdrawn).toEqual([RUN.value]);
    });
  });

  it('goes by what another turn decided for the run at the same moment', async () => {
    const { add } = decisions;
    const decidedFirst = (theirs: ReplayRunDecision) => {
      decisions.add = async (ours) => {
        await add(theirs);
        await add(ours);
      };
    };

    decidedFirst(ReplayRunDecision.decidedToQueue(RUN, OWNER));
    expect(await dispatch.dispatch(ORDER)).toEqual({
      queued: true,
      fingerprint: FINGERPRINT,
    });

    const other = RunId.of('run_other');

    decidedFirst(ReplayRunDecision.decidedToCancel(other, OWNER));
    expect(await dispatch.dispatch({ ...ORDER, run: other })).toEqual({
      queued: false,
      unreplayableReason: 'cancelled',
    });
    expect(runs.enqueued.map((each) => each.run)).toEqual([RUN]);
  });

  it('calls no run cancelled because its decision could not be stored', async () => {
    decisions.add = async () => {
      throw new Error('the database is gone');
    };

    await expect(dispatch.dispatch(ORDER)).rejects.toThrow(
      'the database is gone',
    );
  });

  it('cancels the runs nobody claimed of a replay at its ceiling, and leaves the claimed ones to finish', async () => {
    await dispatch.dispatch(ORDER);
    await dispatch.cancelQueued([RUN]);
    expect(runs.queuedRuns).toEqual(new Set());

    runs.queued = { outcome: 'claimed' };
    await dispatch.cancelQueued([RUN]);
    expect(runs.cancelled).toEqual([]);
  });

  it('lets only the originals start with an answer that Work holds that answer of', async () => {
    const withBoth = RunId.of('run_both');
    const withAccepted = RunId.of('run_accepted');

    trials.answered.set(withBoth.value, ['accepted', 'sent-back']);
    trials.answered.set(withAccepted.value, ['accepted']);

    expect(
      await dispatch.answerable(
        [withBoth, withAccepted, RUN].map((run) => ({
          run,
          answer: 'sent-back',
        })),
      ),
    ).toEqual([withBoth]);
  });
});
