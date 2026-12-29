import type { LinesPort } from '@replays/application/ports/lines.port';
import type {
  QueuedRunCancellation,
  RunStatus,
  RunsPort,
  SearchAgentRun,
} from '@replays/application/ports/runs.port';
import {
  SearchRunDispatch,
  type SearchRunOrder,
} from '@replays/application/services/search-run-dispatch.service';
import {
  AGENT,
  NOW,
  SEARCH_ID,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { ReplaysRequester } from '@replays/domain/value-objects/replays-requester.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const RUN = RunId.of('search_run_1');

const ORDER: SearchRunOrder = {
  run: RUN,
  searchId: SEARCH_ID,
  iteration: 2,
  lineId: STATION.lineId,
  stationId: STATION.stationId,
  agent: AGENT,
  briefing: 'Find a cheaper config.',
};

const REQUESTER = ReplaysRequester.searchIteration(SEARCH_ID, 2);

let stationKept: boolean;
let runsAnAgent: boolean;
let known: RunStatus[];
let outcome: 'enqueued' | 'refused';
let queued: QueuedRunCancellation;
let enqueued: SearchAgentRun[];
let cancelled: string[];
let dispatch: SearchRunDispatch;

const knownFor = (requester: ReplaysRequester | null): RunStatus => ({
  run: RUN,
  requester,
  state: 'queued',
  started: false,
  askedAPerson: false,
  queuedAt: NOW,
  endedAt: null,
});

beforeEach(() => {
  stationKept = true;
  runsAnAgent = true;
  known = [];
  outcome = 'enqueued';
  queued = { outcome: 'cancelled', started: false };
  enqueued = [];
  cancelled = [];
  dispatch = new SearchRunDispatch(
    partial<RunsPort>({
      enqueueSearch: async (run) => {
        enqueued.push(run);
        return { outcome };
      },
      statuses: async () => known,
      leasedBy: async (_run, runner) =>
        runner === 'runner_1' ? REQUESTER : null,
      agentProblem: () => ({ field: 'model', reason: 'unknown' }),
      cancelIfQueued: async () => queued,
      cancel: async (run) => {
        cancelled.push(run.value);
        return { known: true };
      },
    }),
    partial<LinesPort>({
      searchedStation: async () =>
        stationKept
          ? {
              workspaceId: STATION.workspaceId,
              teamId: STATION.teamId,
              runsAnAgent,
              placement: RunnerPlacement.anywhere(),
            }
          : null,
    }),
  );
});

describe('SearchRunDispatch', () => {
  it('enqueues an iteration’s run once for its search, however often it is asked', async () => {
    expect(await dispatch.dispatchSearch(ORDER)).toEqual({ queued: true });

    known = [knownFor(REQUESTER)];
    expect(await dispatch.dispatchSearch(ORDER)).toEqual({ queued: true });

    expect(enqueued).toEqual([
      {
        run: RUN,
        requester: REQUESTER,
        workspaceId: STATION.workspaceId,
        teamId: STATION.teamId,
        agent: AGENT,
        briefing: ORDER.briefing,
        placement: RunnerPlacement.anywhere(),
      },
    ]);
  });

  it('says a run Work refused is not queued, and asks Work for none at a station that runs no agent or is gone', async () => {
    outcome = 'refused';
    expect(await dispatch.dispatchSearch(ORDER)).toEqual({ queued: false });

    outcome = 'enqueued';
    runsAnAgent = false;
    enqueued = [];
    expect(await dispatch.dispatchSearch(ORDER)).toEqual({ queued: false });

    stationKept = false;
    expect(await dispatch.dispatchSearch(ORDER)).toEqual({ queued: false });
    expect(enqueued).toEqual([]);
  });

  it('takes no run of another iteration for its own', async () => {
    known = [knownFor(ReplaysRequester.searchIteration(SEARCH_ID, 1))];

    await expect(dispatch.dispatchSearch(ORDER)).rejects.toThrow(
      InconsistentStateError,
    );
    expect(enqueued).toEqual([]);
  });

  it('stops the run of a stopped search that a runner already claimed, so it spends no more', async () => {
    await dispatch.cancelSearchRun(RUN);
    expect(cancelled).toEqual([]);

    queued = { outcome: 'claimed' };
    await dispatch.cancelSearchRun(RUN);
    expect(cancelled).toEqual([RUN.value]);
  });

  it('leaves a run a runner claimed in time to it, and says what became of one nobody claimed', async () => {
    queued = { outcome: 'claimed' };
    expect(await dispatch.cancelUnclaimedSearchRun(RUN)).toEqual({
      outcome: 'claimed',
    });

    queued = { outcome: 'cancelled', started: true };
    expect(await dispatch.cancelUnclaimedSearchRun(RUN)).toEqual({
      outcome: 'cancelled',
      started: true,
    });

    queued = { outcome: 'ended' };
    expect(await dispatch.cancelUnclaimedSearchRun(RUN)).toEqual({
      outcome: 'ended',
    });
    expect(cancelled).toEqual([]);
  });

  it('knows an iteration only to the runner that holds its run', async () => {
    expect(await dispatch.leasedSearchRun(RUN, 'runner_1')).toEqual({
      searchId: SEARCH_ID,
      iteration: 2,
    });
    expect(await dispatch.leasedSearchRun(RUN, 'runner_2')).toBeNull();
  });

  it('reads the state of the runs of searches only', async () => {
    known = [knownFor(REQUESTER), knownFor(ReplaysRequester.replayOf(RUN))];

    expect(await dispatch.searchRunStatuses([RUN])).toMatchObject([
      { run: RUN, phase: 'queued', started: false },
    ]);
    expect(await dispatch.searchRunStatuses([])).toEqual([]);
  });

  it('says what is wrong with an agent no run can start with', () => {
    expect(dispatch.agentProblem(AGENT)).toEqual({
      field: 'model',
      reason: 'unknown',
    });
  });
});
