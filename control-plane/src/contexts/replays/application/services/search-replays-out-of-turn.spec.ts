import {
  A_JUDGE,
  A_JUDGE_PROFILE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import { RecordSearchProgress } from '@replays/application/services/record-search-progress.service';
import {
  calibrationsFor,
  CLOCK,
  FakeSuppliers,
  IDS,
  InMemoryReplays,
  signalsShowing,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { SearchThresholds } from '@replays/application/services/search-thresholds.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import type { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import { StartSearchReplays } from '@replays/application/services/start-search-replays.service';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { ReplayStarted } from '@replays/domain/events/replay-started.event';
import { SearchReplaysPlanned } from '@replays/domain/events/search-replays-planned.event';
import {
  aBudget,
  AGENT,
  aSet,
  BY,
  candidateOf,
  FINGERPRINT,
  later,
  NOW,
  replayedAs,
  replayFor,
  SEARCH_ID,
  searchRunIds,
  sha256,
} from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import type { JudgeReading } from '@replays/domain/value-objects/team-judge.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const SEED = ReplayId.of('replay_seed');
const AGENT_RUN = RunId.of('search_run_1');
const RUNGS = ['claude-haiku-5-5', 'claude-sonnet-5-5'] as const;

const set = aSet(10);

const candidate = (model: string) => CandidateId.of(`candidate_${model}`);
const replay = (model: string) => ReplayId.of(`replay_${model}`);

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;

// What a search for a fix of the pattern starts from.
const pattern = (
  aim: PatternAim,
  gate: { needed: number; waitDays: number } | null = null,
): Parameters<typeof Search.start>[0] => ({
  id: SEARCH_ID,
  calibrates: false,
  set: set.snapshot,
  agent: AGENT,
  budget: aBudget({ iterations: 1 }),
  objective: 'pattern',
  aim,
  gate,
  split: HeldOutSplit.drawn({
    searchId: SEARCH_ID,
    entries: set.entries,
    hash: sha256,
    excluding: aim.tasks,
  }),
  seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
  trigger: 'request',
  requests: [],
  asks: [
    SearchAsk.of({
      id: CandidateId.of('ask_pattern'),
      name: CandidateName.searched('pattern'),
      hypothesis: Hypothesis.of('Runs cost more than they used to.'),
      requestedBy: null,
      from: 1,
    }),
  ],
  at: NOW,
  by: BY,
});

// A search whose seed showed the pattern on its tasks.
const reproduced = (
  aim: PatternAim,
  gate: { needed: number; waitDays: number } | null = null,
  seedEnd: 'finished' | 'ceiling-reached' = 'finished',
): Search => {
  const runIds = searchRunIds();

  return Search.start(pattern(aim, gate))
    .recordReplayEndState(
      SEED,
      seedEnd,
      { spent: Money.of(5, 'USD'), unpriced: 0 },
      NOW,
      runIds,
      true,
    )
    .reproduced(
      { tasks: 3, shown: 6, scored: 6, otherShown: 1, otherScored: 14 },
      later(1),
      runIds,
    );
};

const costly = PatternAim.of({
  code: '{"detector":"cost-outlier"}',
  shows: 'Runs cost more than they used to',
  gate: 'yes',
  tasks: set.entries.slice(0, 3).map((each) => each.taskId),
  runs: [],
  lowersCost: true,
});

const proposed = (search: Search): Search =>
  RUNGS.reduce(
    (built, model) =>
      built.acceptProposal(
        AGENT_RUN,
        {
          candidateId: candidate(model),
          name: CandidateName.searched(model),
          replayId: replay(model),
        },
        null,
      ),
    search,
  );

const kept = async (search: Search): Promise<void> => {
  await memory.searchRepository.add(search);
  await memory.setRepository.add(set);
  memory.candidates.set(
    search.seed.candidateId.value,
    candidateOf('live', search.seed.candidateId.value),
  );
  for (const model of RUNGS) {
    memory.candidates.set(
      candidate(model).value,
      candidateOf('searched', candidate(model).value),
    );
  }
};

beforeEach(() => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
});

describe('a pattern search whose word of a replay’s end was missed', () => {
  const seen = (signals: SignalledReplays) => {
    const calibrations = calibrationsFor(memory, suppliers);

    return new RecordSearchProgress(
      memory.searchRepository,
      memory.replayRepository,
      new SetHealths(
        suppliers.configs,
        memory.replayRepository,
        memory.candidateRepository,
      ),
      calibrations,
      signals,
      new SearchThresholds(memory.setRepository, suppliers.lines, calibrations),
      IDS,
      CLOCK,
      TRANSACTION,
    ).reconcile(theSearch(), []);
  };
  const theSearch = (): Search => {
    const search = memory.searches.get(SEARCH_ID.value);

    if (!search) {
      throw new Error('The search is gone');
    }

    return search;
  };
  const ran = (id: ReplayId, candidateId: CandidateId, live: boolean) => {
    let next = 0;

    memory.replays.set(
      id.value,
      replayedAs(
        replayFor(
          set,
          id.value,
          candidateId.value,
          live ? null : theSearch().split.searchedRuns,
          live,
        ),
        () => 'completed',
        1,
        'USD',
        undefined,
        () => RunId.of(`${id.value}_run_${next++}`),
      ),
    );
  };
  // The live config's runs show the pattern, and the candidate's do not.
  const shown = new Set(
    Array.from({ length: 20 }, (_, at) => `${SEED.value}_run_${at}`),
  );

  beforeEach(async () => {
    await kept(proposed(reproduced(costly.steppingDown(RUNGS))));
    ran(SEED, theSearch().seed.candidateId, true);
    ran(replay(RUNGS[0]), candidate(RUNGS[0]), false);
  });

  it('passes a rung of the cost ladder that cut the pattern, as its event would have', async () => {
    await seen(signalsShowing(shown));

    expect(theSearch().ladderRungs.map((each) => each.state)).toEqual([
      'passed',
      'skipped',
    ]);
  });

  it('leaves the replay for a later look, rather than call the candidate no help, while its runs cannot be scored', async () => {
    await seen(
      partial<SignalledReplays>({
        of: async () => null,
        dropsOf: async () => null,
      }),
    );

    expect(theSearch().proposals[0]?.replay.hasEnded).toBe(false);

    await seen(signalsShowing(shown));

    expect(theSearch().proposals[0]?.improved).toBe(true);
  });
});

describe('a search’s replays held for want of the team’s judge', () => {
  let reading: JudgeReading;

  const starting = () =>
    new StartSearchReplays(
      memory.searchRepository,
      memory.replayRepository,
      memory.candidateRepository,
      memory.setRepository,
      memory.sides,
      CLOCK,
      TRANSACTION,
      judgesReading(() => reading),
    );

  beforeEach(() => {
    reading = { status: 'set', judge: A_JUDGE, profile: A_JUDGE_PROFILE };
  });

  it('starts only the rung of the cost ladder whose turn it is once the judge is set', async () => {
    await kept(proposed(reproduced(costly.steppingDown(RUNGS))));
    await starting().judgeChanged(set.station.teamId);

    expect([...memory.replays.keys()]).toEqual([replay(RUNGS[0]).value]);
  });

  it('starts a replay once, though its event and a look at the search both ask for it', async () => {
    const search = proposed(reproduced(costly.steppingDown(RUNGS)));

    await kept(search);
    await starting().judgeChanged(set.station.teamId);

    const started = memory.replays.get(replay(RUNGS[0]).value);

    // The look reads the search as it was before the replay started.
    await starting().held(search);

    expect(memory.replays.size).toBe(1);
    expect(memory.replays.get(replay(RUNGS[0]).value)).toBe(started);
  });

  it('starts none of a search that was stopped while it waited for gate tasks', async () => {
    const tasks = set.entries.slice(0, 2).map((each, at) => ({
      taskId: TaskId.of(`task_new_${at}`),
      runId: each.runId,
      at: later(10 + at),
    }));
    const search = reproduced(costly, { needed: 3, waitDays: 21 });
    const stopped = Search.rehydrate({
      id: search.id,
      station: search.station,
      setId: search.setId,
      agent: search.agent,
      budget: search.budget,
      objective: search.objective,
      aim: search.aim,
      gate: search.gate?.frozenAt(later(5)) ?? null,
      split: search.split,
      calibrates: search.calibrates,
      seed: search.seed,
      iterations: [],
      stage: {
        kind: 'waiting',
        stopReason: 'iterations-spent',
        heldOut: [],
        dropped: [],
      },
      asks: search.asks,
      trigger: search.trigger,
      startedAt: search.startedAt,
      version: 0,
      judgeSpends: [],
    })
      .gateTasksFound(tasks)
      .gateProbed(tasks, ReplayId.of('gate_probe'))
      .turnOff(later(20));

    expect(stopped.unendedReplays).toHaveLength(1);

    await kept(stopped);
    await starting().judgeChanged(set.station.teamId);

    expect(memory.replays.size).toBe(0);
  });

  it('starts the replay of a search that waits for gate tasks, which holds no station', async () => {
    const tasks = set.entries.slice(0, 2).map((each, at) => ({
      taskId: TaskId.of(`task_new_${at}`),
      runId: each.runId,
      at: later(10 + at),
    }));
    const probe = ReplayId.of('gate_probe');
    const reopened = reproduced(costly, { needed: 3, waitDays: 21 })
      .acceptProposal(
        AGENT_RUN,
        {
          candidateId: candidate(RUNGS[0]),
          name: CandidateName.searched(RUNGS[0]),
          replayId: replay(RUNGS[0]),
        },
        null,
      )
      .recordRunEnd(
        AGENT_RUN,
        { failed: false, started: false },
        later(2),
        () => RunId.of('none'),
      )
      .recordReplayEndState(
        replay(RUNGS[0]),
        'stopped',
        { spent: Money.none('USD'), unpriced: 0 },
        later(3),
        () => RunId.of('none'),
        false,
      )
      .gateReopened(
        { needed: 3, waitDays: 21 },
        [candidate(RUNGS[0])],
        later(4),
      )
      .gateTasksFound(tasks)
      .gateProbed(tasks, probe);

    expect(reopened.holdsStation).toBe(false);

    await kept(reopened);
    await starting().judgeChanged(set.station.teamId);

    expect([...memory.replays.keys()]).toEqual([probe.value]);
  });

  const planned = (model: string) =>
    starting().planned(
      new SearchReplaysPlanned(
        SEARCH_ID,
        set.workspaceId,
        [replay(model)],
        set.station.lineId,
      ),
    );

  it('starts no rung of the cost ladder before its turn, though its event says so', async () => {
    await kept(proposed(reproduced(costly.steppingDown(RUNGS))));
    await planned(RUNGS[1]);

    expect(memory.replays.size).toBe(0);
  });

  it('starts a candidate’s replay beside the seed, on the runs a seed stopped at its ceiling ran and at the ceiling the search left it', async () => {
    const search = proposed(
      reproduced(costly.steppingDown(RUNGS), null, 'ceiling-reached'),
    );
    const [skipped, ...ran] = search.split.searchedRuns;

    await kept(search);
    memory.replays.set(
      SEED.value,
      replayedAs(
        replayFor(set, SEED.value, search.seed.candidateId.value, ran),
        () => 'completed',
      ),
    );
    await planned(RUNGS[0]);

    const started = present(memory.replays.get(replay(RUNGS[0]).value));
    const terms = present(search.plannedReplay(replay(RUNGS[0]), ran));

    expect(started.entries.map((each) => each.original)).not.toContainEqual(
      skipped,
    );
    expect(started).toMatchObject({
      baseline: false,
      ceiling: terms.ceiling,
      unpricedRate: terms.unpricedRate,
      pairwiseReferenceId: SEED,
      searchId: SEARCH_ID,
      startedAt: CLOCK.now(),
    });
    expect(
      memory.events.find((each) => each instanceof ReplayStarted)?.change.by,
    ).toEqual(ChangeActor.spotlight(set.workspaceId));
  });

  it('plans a candidate’s replay at the price of the cheaper model it changed to', async () => {
    const search = proposed(reproduced(costly.steppingDown(RUNGS)));
    const plannedReplay = vi.spyOn(search, 'plannedReplay');

    await kept(search);
    vi.spyOn(
      present(memory.candidates.get(candidate(RUNGS[0]).value)),
      'changedFrom',
      'get',
    ).mockReturnValue(
      StationChanges.of(FINGERPRINT, [
        {
          part: 'model',
          name: null,
          kind: 'changed',
          was: 'claude-opus-5-5',
          now: RUNGS[0],
        },
      ]),
    );
    await planned(RUNGS[0]);

    const [, , share] = present(plannedReplay.mock.calls[0]);

    // By list price: 100 against 500 cents per million input tokens.
    expect(share).toEqual({ parts: 100, of: 500 });
    expect(memory.replays.size).toBe(1);
  });

  it('has the judge mark the claim of the pattern as often as the search asked', async () => {
    const aim = PatternAim.of({
      code: '{"detector":"claim"}',
      shows: 'Runs leave out the tests',
      gate: 'yes',
      tasks: costly.tasks,
      runs: [],
      claim: 'Adds a test.',
      claimMarks: 2,
    });
    const search = Search.start(pattern(aim));

    await kept(search);
    await starting().held(search);

    expect(memory.replays.get(SEED.value)).toMatchObject({
      patternClaim: 'Adds a test.',
      claimMarks: 2,
    });
  });
});
