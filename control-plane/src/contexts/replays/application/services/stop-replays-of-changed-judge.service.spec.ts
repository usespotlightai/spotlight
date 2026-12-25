import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import { StopReplaysOfChangedJudge } from '@replays/application/services/stop-replays-of-changed-judge.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { ReplayVersionConflictError } from '@replays/domain/exceptions/replay-version-conflict.error';
import {
  aReplay,
  aSearch,
  candidateOf,
  FINGERPRINT,
  NOW,
  ranToEnd,
  runIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { SearchGate } from '@replays/domain/value-objects/search-gate.vo';
import { isWithoutAVerdict } from '@replays/domain/value-objects/search-stop-reason';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import {
  type JudgeReading,
  TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const ANOTHER = TeamJudge.of({
  harness: 'claude-code',
  profile: 'careful',
  model: 'claude-sonnet-4-5',
  effort: 'high',
});

const stopping = async (
  reading: JudgeReading,
  search?: Search,
  given?: Replay,
) => {
  const replay =
    given ?? aReplay(search ? { id: 'replay_seed', searchId: search.id } : {});
  const kept = new Map<string, Replay>([[replay.id.value, replay]]);
  const searched = new Map<string, Search>(
    search ? [[search.id.value, search]] : [],
  );
  const searches: Pick<SearchRepository, 'runningReplays' | 'locked' | 'save'> =
    {
      runningReplays: async () =>
        [...searched.values()].filter((each) => each.runsReplays),
      locked: async (id) => searched.get(id.value) ?? null,
      save: async (saved) => {
        searched.set(saved.id.value, saved);
      },
    };
  const locked = new Set<string>();
  const replays: Pick<
    ReplayRepository,
    'inProgressOfTeam' | 'paused' | 'find' | 'lockedMany' | 'save'
  > = {
    inProgressOfTeam: async () =>
      [...kept.values()].filter((each) => each.isInProgress),
    paused: async () => [...kept.values()].filter((each) => each.isPaused),
    find: async (id) => kept.get(id.value) ?? null,
    lockedMany: async (ids) => {
      for (const id of ids) {
        locked.add(id.value);
      }
      return [...kept.values()].filter((each) => locked.has(each.id.value));
    },
    // Its runs start and end, so another save comes between a read and its save.
    save: async (saved) => {
      if (!locked.has(saved.id.value)) {
        throw new ReplayVersionConflictError(saved.id.value);
      }
      kept.set(saved.id.value, saved);
    },
  };

  await new StopReplaysOfChangedJudge(
    replays,
    searches,
    judgesReading(() => reading),
    { inTransaction: (work) => work() },
    { now: () => NOW, sleep: async () => {} },
  ).judgeChanged(replay.teamId);

  return {
    replay: kept.get(replay.id.value),
    search: search && searched.get(search.id.value),
  };
};

// A pattern search that waits for new tasks to gate its candidates on.
const waitingSearch = (): Search => {
  const search = aSearch();

  return Search.rehydrate({
    id: search.id,
    station: search.station,
    setId: search.setId,
    agent: search.agent,
    budget: search.budget,
    objective: 'pattern',
    aim: PatternAim.of({
      code: 'f',
      shows: 'The run calls bash, and the call fails',
      gate: 'yes',
      tasks: search.split.searched.slice(0, 3).map((each) => each.taskId),
      runs: [],
    }),
    gate: SearchGate.of({ needed: 6, waitDays: 21 }).frozenAt(NOW),
    split: search.split,
    calibrates: false,
    seed: search.seed,
    iterations: [],
    stage: {
      kind: 'waiting',
      stopReason: 'iterations-spent',
      heldOut: [],
      dropped: [],
    },
    asks: [],
    trigger: 'schedule',
    startedAt: NOW,
    version: 1,
    judgeSpends: [],
  });
};

const PROFILE = {
  key: 'careful',
  rules: [],
  mcpServers: [],
  native: {},
  secrets: [],
  sandboxEnv: [],
};

describe('StopReplaysOfChangedJudge', () => {
  it('stops a running replay whose judge the team replaced, since nothing would judge its runs', async () => {
    const { replay } = await stopping({
      status: 'set',
      judge: ANOTHER,
      profile: PROFILE,
    });

    expect(replay?.stoppedBecause).toBe('judge-changed');
  });

  it('ends a calibration paused at its ceiling under the replaced judge, so it never resumes with two judges’ verdicts', async () => {
    const run = RunId.of('replay_run_0');
    const paused = ranToEnd(
      aReplay({
        candidate: candidateOf('live'),
        calibration: true,
        count: 2,
        repeats: 2,
        ceiling: 2,
      })
        .reserving(slots(1), runIds(), NOW)
        .confirm(run, FINGERPRINT, NOW),
      run,
      'completed',
      2.5,
    );

    expect(paused.current).toBe('paused');

    const { replay } = await stopping(
      { status: 'set', judge: ANOTHER, profile: PROFILE },
      undefined,
      paused,
    );

    expect(replay?.current).toBe('stopped');
    expect(replay?.stoppedBecause).toBe('judge-changed');
  });

  it('keeps a replay its judge still judges', async () => {
    const { replay } = await stopping({
      status: 'set',
      judge: A_TEAM_JUDGE,
      profile: PROFILE,
    });

    expect(replay?.stoppedBecause).toBeNull();
  });

  it('keeps a replay while judging is held, so it is judged once the judge is set again', async () => {
    const { replay } = await stopping({ status: 'unset' });

    expect(replay?.stoppedBecause).toBeNull();
  });

  it('ends a search whose seed the replaced judge scored, as judge-changed, with no verdict', async () => {
    const { search } = await stopping(
      { status: 'set', judge: ANOTHER, profile: PROFILE },
      aSearch(),
    );

    expect(search?.isActive).toBe(false);
    expect(search?.stopReason).toBe('judge-changed');
    expect(isWithoutAVerdict('judge-changed')).toBe(true);
  });

  it('ends one that waits for gate tasks too, though it holds no station', async () => {
    const { search } = await stopping(
      { status: 'set', judge: ANOTHER, profile: PROFILE },
      waitingSearch(),
    );

    expect(search?.stopReason).toBe('judge-changed');
  });

  it('leaves a search its judge still judges', async () => {
    const { search } = await stopping(
      { status: 'set', judge: A_TEAM_JUDGE, profile: PROFILE },
      aSearch(),
    );

    expect(search?.isActive).toBe(true);
  });
});
