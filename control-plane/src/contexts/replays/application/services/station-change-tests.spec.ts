import type {
  StationChangeTestOutcome,
  StationChangeTestRequest,
} from '@replays/application/contracts/station-change-tests.contract';
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
import { CancelSearch } from '@replays/application/services/cancel-search.service';
import { CheckSearchReadiness } from '@replays/application/services/check-search-readiness.service';
import {
  FakeJudgedRuns,
  FakePulledChanges,
  FakeSuppliers,
  handsOver,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  peopleWho,
  QUIET,
  refreshingFor,
  withAcceptedChanges,
  snapshotsFor,
  stepsFor,
  TRANSACTION,
  calibrationsFor,
  usageFor,
} from '@replays/application/services/replays.fake-spec';
import { SetHealths } from '@replays/application/services/set-healths.service';
import { StartSearch } from '@replays/application/services/start-search.service';
import { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { LineSearchBudget } from '@replays/domain/aggregates/line-search-budget.aggregate';
import {
  REPLAY_SET_SIZE,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import {
  aBudget,
  aReplay,
  aSearch,
  aSet,
  BY,
  candidateOf,
  replayedAs,
  endOf,
  JUDGE,
  LIVE_FINGERPRINT,
  LIVE_HASHES,
  later,
  measuresOf,
  NOW,
  runIds,
  STATION,
  searchRunIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { REPLAY_SET_PICKED_FROM } from '@replays/domain/services/replay-set-refresh';
import { monthCeilingsOf } from '@replays/domain/services/search-month';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import type { SourceDrift } from '@replays/domain/value-objects/source-drift';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const DAY = 24 * 60 * 60 * 1000;

const CHECKED = CandidateScoring.of({
  checksChanges: true,
  judge: JudgeCriteria.of({ claims: [] }),
  rubricVersion: null,
});

const JUDGED = CandidateScoring.of({
  checksChanges: true,
  judge: JUDGE,
  rubricVersion: RubricVersion.of('e'.repeat(64)),
});

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let pullRequests: InMemoryConfigPullRequests;
let now: Date;
let policy: SearchPolicy;
let scoring: CandidateScoring;
let liveBlock: Record<string, unknown>;
let drift: SourceDrift;
let standard: CalibrationStandard;
// The models the workspace's runners report for the station's harness.
let harnessModels: readonly string[];
// Who may start a search now, asked by team and person.
let mayStart: (teamId: string, person: string) => boolean;

let slept: number[];
// What the service warned of.
let warned: unknown[];
let whileAsleep: () => void;

const clock: ClockPort = {
  now: () => now,
  sleep: async (ms) => {
    slept.push(ms);
    whileAsleep();
  },
};

const NO_SPENDING = {
  searches: [],
  judged: new Map(),
  canaryExtra: Money.none('USD'),
  judgeProposals: Money.none('USD'),
  replayJudging: Money.none('USD'),
  secondJudgings: Money.none('USD'),
};

const policyOf = (over: Partial<Parameters<typeof SearchPolicy.of>[0]> = {}) =>
  SearchPolicy.of({
    enabled: true,
    monthlyCeiling: 50,
    currency: 'USD',
    ceiling: 10,
    periodMilliseconds: 7 * DAY,
    onAlert: true,
    cooldownMilliseconds: 3 * DAY,
    agent: null,
    iterations: 2,
    repeats: null,
    objective: null,
    requestsPerDay: 3,
    ...over,
  });

// Each joins a search of its own, so each takes one of the day's requests.
const joinOf = (request: string) => ({
  searchId: SearchId.of(`search_of_${request}`),
  request: CandidateId.of(request),
  at: now,
  requestsPerDay: 3,
  ofSearch: () => false,
});

// The readiness check the service meets; a test may refuse it as a station whose replays do not track live work would.
let readinessOf = (readiness: CheckSearchReadiness): CheckSearchReadiness =>
  readiness;

const tests = (judged = new FakeJudgedRuns()) => {
  const refreshing = refreshingFor(
    memory,
    suppliers,
    suppliers.insights,
    new FakePulledChanges(),
    judged,
  );
  const healths = new SetHealths(
    suppliers.configs,
    memory.replayRepository,
    memory.candidateRepository,
  );

  return new StationChangeTests(
    suppliers.lines,
    suppliers.configs,
    {
      ...peopleWho(true),
      membershipOn: async (teamId, principal) =>
        principal.kind === 'person' &&
        mayStart(teamId.value, principal.userId.value)
          ? { workspaceId: STATION.workspaceId, mayPlan: true }
          : null,
    },
    memory.scheduleRepository,
    memory.setRepository,
    memory.searchRepository,
    memory.candidateRepository,
    pullRequests,
    refreshing,
    readinessOf(
      new CheckSearchReadiness(
        memory.setRepository,
        memory.searchRepository,
        healths,
        suppliers.dispatch,
        calibrationsFor(memory, suppliers, standard, refreshing),
        memory.months(),
        { sha256: (text: string) => text },
        IDS,
        clock,
      ),
    ),
    new StartSearch(
      snapshotsFor(memory, suppliers),
      stepsFor(memory, suppliers, clock),
      memory.setRepository,
      memory.searchRepository,
      memory.scheduleRepository,
      memory.budgetRepository,
      memory.months(),
      { sha256: (text: string) => text },
      IDS,
      clock,
      TRANSACTION,
      judgesReading(),
      usageFor(memory),
    ),
    memory.months(),
    snapshotsFor(memory, suppliers),
    stepsFor(memory, suppliers, clock),
    IDS,
    clock,
    TRANSACTION,
    { of: async () => drift },
    new CancelSearch(
      memory.searchRepository,
      memory.replayRepository,
      suppliers.dispatch,
      new CancelReplayRuns(suppliers.dispatch),
      clock,
      TRANSACTION,
    ),
    usageFor(memory),
    { of: async () => harnessModels },
    { ...QUIET, warn: (fields) => void warned.push(fields) },
  );
};

const asked = (
  over: Partial<StationChangeTestRequest> = {},
  service = tests(),
): Promise<StationChangeTestOutcome> =>
  service.request({
    workspaceId: STATION.workspaceId,
    teamId: STATION.teamId,
    lineId: STATION.lineId,
    stationId: STATION.stationId,
    requester: UserId.of('user_asking'),
    mode: 'test',
    name: 'shorter-prompt',
    hypothesis: 'Fewer missed tests.',
    fields: { prompt: 'Test first.' },
    ...over,
  });

const validatedBlocks = (): unknown[] => {
  const validated: unknown[] = [];
  const validate = suppliers.configs.validate.bind(suppliers.configs);

  suppliers.configs.validate = async (...args) => {
    validated.push(args[2]);
    return validate(...args);
  };

  return validated;
};

// The config validates as one that runs as the live config does.
const unchanged = (): void => {
  const validate = suppliers.configs.validate.bind(suppliers.configs);

  suppliers.configs.validate = async (...args) => {
    const validated = await validate(...args);

    return validated?.ok
      ? { ...validated, hashes: validated.liveHashes }
      : validated;
  };
};

// A run a replay can start from, of a task the replay set does not hold yet.
const ranOnce = (task: string) => ({
  runId: RunId.of(`run_of_${task}`),
  taskId: TaskId.of(task),
  stationId: STATION.stationId,
  unreplayableReason: null,
  reason: null,
  sentBackOnly: false,
  replyToFirstAsk: null,
  endedAt: NOW,
});

const questionPinned = () =>
  [...memory.sets.values()][0]?.referenceOf(RunId.of('original_0'))?.question;

// The line has a replay_check, with room for what a test replays.
const replayChecked = (): void => {
  const configs = suppliers.configs.live;

  suppliers.configs.live = async (...args) => {
    const config = await configs(...args);

    return (
      config && {
        ...config,
        threshold: ReplayThreshold.of({
          maxRegressions: 0,
          ceiling: 100,
          currency: 'USD',
          minGain: 0.05,
        }),
      }
    );
  };
};

const searches = (): Search[] => [...memory.searches.values()];

const finished = (id: string, spent: number, currency = 'USD'): Search =>
  aSearch({
    id,
    set: aSet(10),
    budget: SearchBudget.of({
      iterations: 3,
      perIteration: 2,
      ceiling: Money.ceiling(100, currency),
    }),
  }).recordReplayEndState(
    ReplayId.of('replay_seed'),
    'ceiling-reached',
    { spent: Money.of(spent, currency), unpriced: 0 },
    NOW,
    searchRunIds(),
    true,
    true,
  );

const withSet = async (set: ReplaySet) => {
  memory.sets.clear();
  await memory.setRepository.add(withAcceptedChanges(suppliers.insights, set));
};

// A full set that has no room for this task, whose accepted run can be replayed: only the set's one sent-back run has been in it for long enough to give way, and the next refresh would bring that one back in the task's place.
const withNoRoomFor = async (task: string): Promise<void> => {
  const full = aSet(REPLAY_SET_SIZE);
  const [sentBack] = full.runs;
  const waiting = { ...ranOnce(task), endedAt: later(-60 * 60_000) };

  await withSet(
    ReplaySet.rehydrate({
      id: full.id,
      station: full.station,
      entries: full.entries.map((each, at) =>
        ReplaySetEntry.of({
          runId: each.runId,
          taskId: each.taskId,
          endedAt: each.endedAt,
          reference: each.reference,
          addedAt: later(at === 0 ? -DAY : -5 * 60_000),
        }),
      ),
      createdAt: later(-DAY),
      refreshedAt: null,
      lastRefresh: null,
      failedRefreshes: null,
      stationGoneAt: null,
      dropped: [],
      version: 0,
    }),
  );
  suppliers.insights.sentBack.add(sentBack.value);
  suppliers.insights.acceptedLater.set(waiting.runId.value, 'accepted_waiting');
  suppliers.trialableRuns.recent = [
    { ...ranOnce('task_0'), runId: sentBack },
    waiting,
  ];
};

const verdictOf = (claimResults: readonly boolean[]) =>
  JudgeVerdict.of({
    claimResults,
    claims: [...JUDGE.claims],
    passThreshold: 1,
    model: 'judge/model',
    reference: true,
    reasons: [],
    guidance: null,
  });

const PASSED = ChangeChecks.of([
  {
    repository: 'api',
    state: 'passed',
    skip: null,
    failedAt: [],
    spent: ModelSpent.of([], 0),
  },
]);

const judgedTwice = async (
  secondOf: (place: number) => readonly boolean[],
): Promise<void> => {
  const live = candidateOf(
    'live',
    'candidate_live',
    JUDGE,
    'npm test',
    LIVE_FINGERPRINT,
  );
  const started = Replay.start({
    judge: A_TEAM_JUDGE,
    id: ReplayId.of('replay_calibration'),
    set: aSet(10).snapshot,
    candidate: live.asReplayed,
    baseline: false,
    ceiling: Money.ceiling(100, 'USD'),
    at: NOW,
    by: BY,
    repeats: 2,
    calibration: true,
  });
  const reserved = started.reserving(
    slots(started.entries.length),
    runIds(),
    new Date(),
  );
  const judged = reserved.entries.reduce((built, entry) => {
    const run = present(entry.run);

    return built
      .confirm(run, LIVE_FINGERPRINT, NOW)
      .recordRunEnd(run, endOf('completed'))
      .measure(run, measuresOf(1), later(61_000))
      .recordReview(run, PASSED, null, later(62_000))
      .recordVerdict(run, verdictOf([true, true]), later(63_000));
  }, reserved);
  const rejudged = judged.entries.reduce(
    (built, entry, place) =>
      built.recordRejudgment(present(entry.run), verdictOf(secondOf(place))),
    judged,
  );

  await memory.candidateRepository.add(live);
  await memory.replayRepository.add(rejudged);
};

beforeEach(async () => {
  slept = [];
  warned = [];
  whileAsleep = () => {};
  harnessModels = [];
  mayStart = () => true;
  drift = { kind: 'matches' };
  standard = CalibrationStandard.of({ refuses: false });
  memory = new InMemoryReplays();
  memory.startsPlannedReplays = true;
  suppliers = new FakeSuppliers();
  pullRequests = new InMemoryConfigPullRequests();
  now = NOW;
  policy = policyOf();
  scoring = CHECKED;
  liveBlock = { key: 'build', name: 'Build', kind: 'work' };
  suppliers.configs.live = async () => ({
    lineKey: 'delivery',
    block: StationBlock.of(liveBlock),
    fingerprint: LIVE_FINGERPRINT,
    agentFingerprint: LIVE_FINGERPRINT,
    scoring,
    hashes: LIVE_HASHES,
    threshold: null,
    search: policy,
    agent: SearchAgent.of({
      harness: 'claude-code',
      model: null,
      effort: null,
    }),
  });

  const set = aSet(10);

  await memory.setRepository.add(withAcceptedChanges(suppliers.insights, set));
  await memory.scheduleRepository.add(
    StationSearchSchedule.create({ station: STATION, setId: set.id, at: NOW }),
  );
});

describe('StationChangeTests', () => {
  it('starts a one-iteration test with no search agent, asked for by the person', async () => {
    suppliers.dispatch.invalidAgent = {
      field: 'harness',
      reason: 'is unknown',
    };

    expect(await asked()).toMatchObject({
      outcome: 'started',
      mode: 'test',
      iterations: 1,
    });

    const [search] = searches();

    expect(search.trigger).toBe('request');
    expect(search.agent).toBeNull();
    expect(search.budget.agentRuns).toBe(false);
    expect(search.requests.map((each) => each.requestedBy.value)).toEqual([
      'user_asking',
    ]);
  });

  it('tests a person’s own fix on its pattern’s tasks, gated on the evidence tasks it holds out, with no wait for new ones and no agent (R7-5)', async () => {
    const pattern = PatternAim.of({
      code: '{"mode":"failing-tool-call","failure":"f"}',
      shows: 'The run calls cat on a path that is not there',
      gate: 'yes',
      tasks: [0, 1, 2, 3].map((at) => TaskId.of(`task_${at}`)),
      runs: [],
    });

    expect(await asked({ pattern })).toMatchObject({
      outcome: 'started',
      mode: 'test',
      iterations: 1,
    });

    const [search] = searches();

    expect(search.objective).toBe('pattern');
    expect(search.aim?.quiet).toBe(true);
    expect(search.aim?.provesOnCanary).toBe(false);
    expect(search.gate).toBeNull();
    expect(search.agent).toBeNull();
    expect(search.requests.map((each) => each.requestedBy.value)).toEqual([
      'user_asking',
    ]);
  });

  it('refuses a search with no agent, but not a test', async () => {
    suppliers.dispatch.invalidAgent = {
      field: 'harness',
      reason: 'is unknown',
    };

    expect(await asked({ mode: 'search' })).toMatchObject({
      outcome: 'refused',
      code: 'no-agent',
    });
  });

  it('answers a retry of the same change by the same person with the earlier answer', async () => {
    const first = await asked();
    const again = await asked();

    expect(again).toEqual(first);
    expect(searches()).toHaveLength(1);
    expect(searches()[0]?.requests).toHaveLength(1);
  });

  it('answers a retry of a person’s own fix for a pattern with the earlier answer, and refuses the same change for another pattern', async () => {
    const aimedAt = (failure: string, claim: string | null = null) =>
      PatternAim.of({
        code: JSON.stringify({ mode: 'failing-tool-call', failure }),
        shows: 'The run calls cat on a path that is not there',
        gate: 'yes',
        tasks: [0, 1, 2, 3].map((at) => TaskId.of(`task_${at}`)),
        runs: [],
        claim,
      });
    const first = await asked({ pattern: aimedAt('f') });

    expect(first).toMatchObject({ outcome: 'started', mode: 'test' });
    expect(await asked({ pattern: aimedAt('f') })).toEqual(first);

    for (const other of [
      aimedAt('g'),
      aimedAt('f', 'It reads no such path.'),
    ]) {
      expect(await asked({ pattern: other })).toMatchObject({
        outcome: 'refused',
        code: 'search-running',
        reason:
          'The station is running another search. A fix for a pattern needs a search of its own: ask for it again once that one ends.',
      });
    }

    expect(searches()).toHaveLength(1);
  });

  it('takes a change for a pattern and the same change for none as two requests, whichever came first', async () => {
    const pattern = PatternAim.of({
      code: 'cat-missing-path',
      shows: 'The run calls cat on a path that is not there',
      gate: 'yes',
      tasks: [0, 1, 2, 3].map((at) => TaskId.of(`task_${at}`)),
      runs: [],
    });

    for (const [first, second] of [
      [{ pattern }, {}],
      [{}, { pattern }],
    ]) {
      memory.searches.clear();

      expect(await asked(first)).toMatchObject({ outcome: 'started' });
      expect(await asked(second)).toMatchObject({ code: 'search-running' });
    }
  });

  it('answers a change and an ask that were sent twice at once with the same answer, and counts and keeps each once', async () => {
    const { locked } = memory.searchRepository;
    // The same request is answered whole just before the first one joins.
    const sentTwice = async (over: Partial<StationChangeTestRequest>) => {
      const answers: StationChangeTestOutcome[] = [];

      Object.assign(memory.searchRepository, {
        locked: async (id: SearchId) => {
          Object.assign(memory.searchRepository, { locked });
          answers.push(await asked(over));

          return locked(id);
        },
      });
      answers.push(await asked(over));

      return answers;
    };

    await asked({ mode: 'search', name: 'first' });

    const [change, changeAgain] = await sentTwice({});

    expect(change).toMatchObject({ outcome: 'joined', mode: 'test' });
    expect(changeAgain).toEqual(change);
    expect(memory.candidates.size).toBe(3);

    unchanged();

    const [ask, askAgain] = await sentTwice({
      mode: 'search',
      name: 'pattern-p2',
      fields: {},
    });

    expect(ask).toMatchObject({ outcome: 'joined', iteration: 2 });
    expect(askAgain).toEqual(ask);
    expect(searches()[0]?.asks).toHaveLength(1);

    const schedule = present(memory.schedules.get(STATION.stationId.value));

    expect(schedule.pendingSteps).toEqual([]);
    expect(schedule.requests?.counted).toHaveLength(1);
  });

  it.each([
    ['a change', {}],
    ['an ask', { mode: 'search' as const, fields: {} }],
  ])(
    'does not say that %s joined when the search it joined a moment ago was stopped since',
    async (kind, over) => {
      await asked({ mode: 'search', name: 'first' });

      if (kind === 'an ask') {
        unchanged();
      }

      const { locked } = memory.searchRepository;

      Object.assign(memory.searchRepository, {
        locked: async (id: SearchId) => {
          Object.assign(memory.searchRepository, { locked });
          expect(await asked(over)).toMatchObject({ outcome: 'joined' });
          await memory.searchRepository.save(
            present(await locked(id)).stop(NOW, BY),
          );

          return locked(id);
        },
      });

      expect(await asked(over)).toMatchObject({ code: 'search-running' });
    },
  );

  describe('when a search that is not saved yet took the last of it', () => {
    // The search of the first request shows only once the second one waited.
    const showsOnceAsked = async () => {
      const first = await asked();
      const { activeAtStation } = memory.searchRepository;

      Object.assign(memory.searchRepository, {
        activeAtStation: async () => null,
      });
      whileAsleep = () => {
        Object.assign(memory.searchRepository, { activeAtStation });
      };

      return first;
    };

    it.each([
      ['request of the day', { requestsPerDay: 1 }],
      ['room of the month', { monthlyCeiling: 10 }],
    ])(
      'answers the same request, for the last %s, with what became of it',
      async (_last, left) => {
        policy = policyOf(left);

        const first = await showsOnceAsked();

        expect(first).toMatchObject({ outcome: 'started' });
        expect(await asked()).toEqual(first);
        expect(slept).toEqual([200]);
        expect(searches()).toHaveLength(1);
      },
    );

    it.each([
      ['request of the day', { requestsPerDay: 1 }],
      ['room of the month', { monthlyCeiling: 10 }],
    ])(
      'joins the search with another change, for the last %s, and counts no other request',
      async (_last, left) => {
        policy = policyOf(left);
        await showsOnceAsked();

        expect(await asked({ name: 'second' })).toMatchObject({
          outcome: 'joined',
        });
        expect(searches()).toHaveLength(1);
        expect(
          memory.schedules.get(STATION.stationId.value)?.requests?.counted,
        ).toHaveLength(1);
      },
    );

    it('refuses after three looks, and starts no search even where the last request came back meanwhile', async () => {
      policy = policyOf({ requestsPerDay: 1 });

      const schedule = present(memory.schedules.get(STATION.stationId.value));

      memory.schedules.set(
        STATION.stationId.value,
        schedule.requested(joinOf('a')),
      );
      whileAsleep = () => {
        memory.schedules.set(STATION.stationId.value, schedule);
      };

      expect(await asked()).toMatchObject({ code: 'request-limit' });
      expect(slept).toEqual([200, 400]);
      expect(searches()).toEqual([]);
    });
  });

  describe('while the running search goes on to its next iteration', () => {
    const AN_ASK = { mode: 'search' as const, fields: {} };
    const goneOn = (search: Search): Search =>
      search.recordReplayEndState(
        ReplayId.of('replay_seed'),
        'finished',
        { spent: Money.of(5, 'USD'), unpriced: 0 },
        NOW,
        searchRunIds(),
        true,
      );
    const counted = () =>
      memory.schedules.get(STATION.stationId.value)?.requests?.counted ?? [];

    beforeEach(async () => {
      await memory.candidateRepository.add(
        candidateOf('live', 'candidate_live', null, null, LIVE_FINGERPRINT),
      );
      await memory.searchRepository.add(
        aSearch({ set: aSet(10), budget: aBudget({ iterations: 3 }) }),
      );
    });

    it.each([
      ['a change', {}],
      ['an ask', AN_ASK],
    ])('takes %s into that one, and counts it once', async (kind, over) => {
      if (kind === 'an ask') {
        unchanged();
      }

      const { locked } = memory.searchRepository;

      Object.assign(memory.searchRepository, {
        locked: async (id: SearchId) => {
          Object.assign(memory.searchRepository, { locked });
          await memory.searchRepository.save(goneOn(present(await locked(id))));

          return locked(id);
        },
      });

      expect(await asked(over)).toMatchObject({
        outcome: 'joined',
        iteration: 2,
      });
      expect(counted()).toHaveLength(1);
      expect(memory.candidates.size).toBe(kind === 'an ask' ? 1 : 2);
      expect(
        memory.schedules.get(STATION.stationId.value)?.pendingSteps,
      ).toEqual([]);
    });

    it('refuses a change once it went on three times, and leaves nothing of it', async () => {
      const { locked } = memory.searchRepository;
      let looks = 0;

      Object.assign(memory.searchRepository, {
        locked: async (id: SearchId) => {
          looks += 1;

          return goneOn(present(await locked(id)));
        },
      });

      expect(await asked()).toMatchObject({ code: 'search-running' });
      expect(looks).toBe(3);
      expect(counted()).toEqual([]);
      expect(memory.candidates.size).toBe(1);
    });
  });

  it('says that the station is gone once its set was told so', async () => {
    const [set] = memory.sets.values();

    await memory.setRepository.save(set.stationLeft(now));

    expect(await asked()).toMatchObject({ code: 'station-gone' });
  });

  it('says that the station is gone when it leaves the line after its set was refreshed', async () => {
    const live = suppliers.configs.live.bind(suppliers.configs);
    let looks = 0;

    suppliers.configs.live = async (...of) => {
      looks += 1;

      return looks === 1 ? live(...of) : null;
    };

    expect(await asked()).toMatchObject({ code: 'station-gone' });
    expect(searches()).toEqual([]);
    expect(memory.budgets.size).toBe(0);
  });

  it('says that the station is gone when it leaves the line while a search starts, and leaves nothing of the start', async () => {
    const { locked } = memory.setRepository;

    Object.assign(memory.setRepository, {
      locked: async (id: ReplaySetId) =>
        (await locked(id))?.stationLeft(now) ?? null,
    });

    expect(await asked()).toMatchObject({
      outcome: 'refused',
      code: 'station-gone',
      reason: 'The station is no longer on the line.',
    });
    expect(searches()).toEqual([]);
    expect(memory.candidates.size).toBe(0);
    expect(memory.schedules.get(STATION.stationId.value)?.pendingSteps).toEqual(
      [],
    );
  });

  it('answers a retry of a test that joined a search as a test', async () => {
    await asked({ mode: 'search', name: 'first' });

    const joined = await asked();

    expect(joined).toMatchObject({ outcome: 'joined', mode: 'test' });
    expect(await asked()).toEqual(joined);
  });

  it('validates the change with the fields it leaves out taken from the live config', async () => {
    const validated = validatedBlocks();

    await asked({ fields: { model: 'claude-haiku-5-5' } });

    expect(validated).toEqual([
      { key: 'build', name: 'Build', kind: 'work', model: 'claude-haiku-5-5' },
    ]);
  });

  it('takes the fields a change to a running search leaves out from the starting config of the search', async () => {
    await asked({ mode: 'search' });
    liveBlock = { key: 'build', name: 'Build', kind: 'work', color: '#000000' };
    const validated = validatedBlocks();

    await asked({
      name: 'second',
      requester: UserId.of('user_other'),
      fields: { model: 'claude-haiku-5-5' },
    });

    expect(validated).toEqual([
      { key: 'build', name: 'Build', kind: 'work', model: 'claude-haiku-5-5' },
    ]);
  });

  it('refuses a change to a field a test may not change', async () => {
    expect(await asked({ fields: { color: '#000000' } })).toMatchObject({
      outcome: 'invalid',
      problems: [{ path: 'station.color' }],
    });
  });

  it('refuses a change to a field the search keeps', async () => {
    policy = policyOf({ keep: ['model'] });

    expect(
      await asked({ fields: { model: 'claude-haiku-5-5' } }),
    ).toMatchObject({
      outcome: 'invalid',
      problems: [
        {
          path: 'station.model',
          reason: expect.stringContaining(
            'This search keeps the station’s model',
          ) as unknown,
        },
      ],
    });
    expect(searches()).toEqual([]);
  });

  it('holds a change that joins a running search to the fields that search kept as it started, whatever the line keeps now', async () => {
    policy = policyOf({ keep: ['effort'] });
    await asked({ mode: 'search' });
    policy = policyOf({ keep: ['model'] });

    const joining = (name: string, fields: Record<string, unknown>) =>
      asked({ name, requester: UserId.of('user_other'), fields });

    expect(searches()[0]?.keep).toEqual(['effort']);
    expect(await joining('second', { effort: 'low' })).toMatchObject({
      outcome: 'invalid',
      problems: [{ path: 'station.effort' }],
    });
    expect(await joining('third', { model: 'claude-haiku-5-5' })).toMatchObject(
      { outcome: 'joined' },
    );
  });

  it('adds a change to a running search, and refuses a name another candidate has', async () => {
    await asked({ mode: 'search' });

    expect(await asked({ requester: UserId.of('user_other') })).toEqual({
      outcome: 'invalid',
      problems: [
        {
          path: 'name',
          reason: 'names another candidate of the running search already',
        },
      ],
    });
    expect(
      await asked({ name: 'second', requester: UserId.of('user_other') }),
    ).toMatchObject({ outcome: 'joined', iteration: 1, iterations: 2 });
  });

  const NOT_ON_TEAM = {
    outcome: 'refused',
    code: 'may-not-spend',
    reason:
      'Only members of the team and workspace admins can start or join a test or search of its stations.',
  };

  it.each(['test', 'search'] as const)(
    'starts no %s for a person who is not on the team',
    async (mode) => {
      mayStart = (teamId, person) =>
        teamId === STATION.teamId.value && person !== 'user_asking';

      expect(await asked({ mode })).toEqual(NOT_ON_TEAM);
      expect(searches()).toEqual([]);
      expect(
        await asked({ mode, requester: UserId.of('user_other') }),
      ).toMatchObject({ outcome: 'started' });
    },
  );

  it('lets a person removed from the team after their search began add nothing more to it', async () => {
    await asked({ mode: 'search' });
    mayStart = () => false;

    expect(await asked({ name: 'second' })).toEqual(NOT_ON_TEAM);
    expect(searches()[0]?.requests).toHaveLength(1);
  });

  it('asks for no person’s place on the team when Spotlight asks by itself', async () => {
    unchanged();
    mayStart = () => false;

    expect(
      await asked({
        mode: 'search',
        name: 'pattern-p1',
        fields: {},
        requester: null,
      }),
    ).toMatchObject({ outcome: 'started' });
  });

  it('starts a search that asks its agent to fix the problem when a search request changes nothing, with no candidate of its own', async () => {
    unchanged();

    expect(
      await asked({ mode: 'search', name: 'pattern-p1', fields: {} }),
    ).toMatchObject({ outcome: 'started', mode: 'search' });

    const [search] = searches();

    expect(search.trigger).toBe('request');
    expect(search.startedBySpotlight).toBe(false);
    expect(search.requests).toEqual([]);
    expect(search.proposals).toEqual([]);
    expect(
      search.asks.map((each) => ({
        name: each.name.value,
        hypothesis: each.hypothesis.value,
        requestedBy: each.requestedBy?.value,
        from: each.from,
      })),
    ).toEqual([
      {
        name: 'pattern-p1',
        hypothesis: 'Fewer missed tests.',
        requestedBy: 'user_asking',
        from: 1,
      },
    ]);
    expect(
      await asked({ mode: 'search', name: 'pattern-p1', fields: {} }),
    ).toMatchObject({ outcome: 'started' });
    expect(searches()[0]?.asks).toHaveLength(1);
  });

  it('starts a search Spotlight asks by itself for a pattern, with no person behind the ask, and answers its retry with the earlier answer', async () => {
    unchanged();

    expect(
      await asked({
        mode: 'search',
        name: 'pattern-p1',
        fields: {},
        requester: null,
      }),
    ).toMatchObject({ outcome: 'started', mode: 'search' });

    const [search] = searches();

    expect(search.asks.map((each) => each.requestedBy)).toEqual([null]);
    expect(search.startedBySpotlight).toBe(true);
    expect(
      await asked({
        mode: 'search',
        name: 'pattern-p1',
        fields: {},
        requester: null,
      }),
    ).toMatchObject({ outcome: 'started' });
    expect(searches()[0]?.asks).toHaveLength(1);
  });

  it('refuses a config change Spotlight would propose by itself, since only a person proposes one', async () => {
    expect(await asked({ mode: 'search', requester: null })).toEqual({
      outcome: 'invalid',
      problems: [
        {
          path: 'station',
          reason:
            'changes the config, and only a person proposes a change: Spotlight only asks a search to fix a pattern',
        },
      ],
    });
    expect(searches()).toEqual([]);
  });

  it('adds an ask to a running search for the agent iteration after the waiting requested candidate, and answers a retry with the earlier answer', async () => {
    await asked({ mode: 'search' });
    unchanged();

    const ask = {
      mode: 'search' as const,
      name: 'pattern-p2',
      requester: UserId.of('user_other'),
      fields: {},
    };

    expect(await asked(ask)).toMatchObject({ outcome: 'joined', iteration: 2 });
    expect(await asked(ask)).toMatchObject({ outcome: 'joined', iteration: 2 });

    const [search] = searches();

    expect(search.requests.map((each) => each.name.value)).toEqual([
      'shorter-prompt',
    ]);
    expect(search.asks.map((each) => each.name.value)).toEqual(['pattern-p2']);
  });

  it('refuses an ask at a station with no search agent to answer it', async () => {
    suppliers.dispatch.invalidAgent = {
      field: 'harness',
      reason: 'is unknown',
    };
    unchanged();

    expect(
      await asked({ mode: 'search', name: 'pattern-p3', fields: {} }),
    ).toMatchObject({ outcome: 'refused', code: 'no-agent' });
    expect(searches()).toEqual([]);
  });

  it('rejects a test that changes nothing the station runs with', async () => {
    unchanged();

    expect(await asked({ fields: {} })).toMatchObject({
      outcome: 'invalid',
      problems: [
        {
          path: 'station',
          reason: expect.stringContaining('changes nothing') as unknown,
        },
      ],
    });
    expect(searches()).toEqual([]);
  });

  it('validates a field that differs only in how its accents are written in the form the live config has, and one that changes with its accents joined', async () => {
    liveBlock = {
      key: 'build',
      name: 'Build',
      kind: 'work',
      prompt: 'Pr\u00fcfe es.',
    };
    const blocks = validatedBlocks();

    await asked({ fields: { prompt: 'Pru\u0308fe es.' } });
    await asked({ fields: { prompt: 'Pru\u0308fe es gut.' } });

    expect(blocks).toMatchObject([
      { prompt: 'Pr\u00fcfe es.' },
      { prompt: 'Pr\u00fcfe es gut.' },
    ]);
  });

  it('checks search off before anything else', async () => {
    policy = policyOf({ enabled: false });
    memory.sets.clear();

    expect(await asked()).toMatchObject({ code: 'search-off' });
  });

  it('refuses a station with no replay set, or too few tasks', async () => {
    await withSet(aSet(4));

    expect(await asked()).toMatchObject({
      code: 'set-too-small',
      reason: expect.stringContaining(
        'The station’s replay set has 4 tasks to measure a change on; Spotlight needs at least 5. Merge or accept 1 more task at this station.',
      ) as unknown,
    });

    memory.sets.clear();

    expect(await asked()).toMatchObject({ code: 'no-replay-set' });
  });

  it('sizes a search down to what the month has left, and refuses only its smallest plan, naming what it needs (R11-P3-28)', async () => {
    const live = candidateOf(
      'live',
      'candidate_live',
      JUDGE,
      'npm test',
      LIVE_FINGERPRINT,
    );

    await memory.candidateRepository.add(live);
    await memory.replayRepository.add(
      replayedAs(
        Replay.start({
          judge: A_TEAM_JUDGE,
          id: ReplayId.of('replay_pricey'),
          set: aSet(10).snapshot,
          candidate: live.asReplayed,
          baseline: true,
          ceiling: Money.ceiling(100, 'USD'),
          at: NOW,
          by: BY,
        }),
        (original) => (original.endsWith('1') ? 'completed' : 'failed'),
        3,
      ),
    );

    policy = policyOf({
      ceilingSized: true,
      monthlyCeiling: 20,
      iterations: 3,
    });

    const refused = await asked();
    const reason = refused.outcome === 'refused' ? refused.reason : '';
    const needs = Number(/smallest plan of (\d+\.\d\d) USD/.exec(reason)?.[1]);

    expect(refused).toMatchObject({ code: 'monthly-ceiling' });
    // It names its own smallest plan, which the month cannot hold, not the line's 10 USD search setting.
    expect(needs).toBeGreaterThan(20);
    // No month at 20 USD holds it, so no reset is offered (R11-P3-31).
    expect(reason).toBe(
      `No month at 20.00 USD monthly_ceiling holds this search's smallest plan of ${needs.toFixed(2)} USD; raise monthly_ceiling to at least ${needs.toFixed(2)} USD.`,
    );

    // A revert a person closed while the worse pick is live is still named with the month (R11-P3-45).
    const source = {
      repository: Repository.of('acme/platform'),
      path: 'teams/core/delivery.tf',
    };
    const opened = (number: number, basedOn: string, proposing: string) => ({
      url: PullRequestUrl.of(`https://github.com/acme/platform/pull/${number}`),
      number,
      hostId: 700 + number,
      repository: Repository.of('acme/platform'),
      basedOn: StationFingerprint.of(basedOn.repeat(64)),
      proposing: StationFingerprint.of(proposing.repeat(64)),
    });
    const pick = ConfigPullRequest.pick({
      id: ConfigPullRequestId.of('pull_pick'),
      searchId: SearchId.of('search_picked'),
      candidateId: CandidateId.of('candidate_one'),
      station: STATION,
      stationKey: 'build',
      candidateName: CandidateName.rehydrate('one'),
      lineKey: 'delivery',
      source,
      at: NOW,
      by: BY,
    })
      .open(opened(7, 'd', 'e'), NOW)
      .recordHostClose({ merged: true, at: NOW })
      .liveSeen(
        { fingerprint: StationFingerprint.of('e'.repeat(64)), status: null },
        NOW,
      );

    await pullRequests.add(pick);
    await pullRequests.add(
      ConfigPullRequest.proposeRevert({
        id: ConfigPullRequestId.of('pull_revert'),
        of: pick,
        lineKey: 'delivery',
        source,
        at: NOW,
        by: BY,
      })
        .open(opened(8, 'e', 'd'), NOW)
        .recordHostClose({ merged: false, at: NOW }),
    );

    expect(await asked()).toMatchObject({
      code: 'monthly-ceiling',
      reason: expect.stringContaining(
        'or reopen and merge the revert in https://github.com/acme/platform/pull/8',
      ) as unknown,
    });
    pullRequests.stored.clear();

    policy = policyOf({
      ceilingSized: true,
      monthlyCeiling: needs,
      iterations: 3,
    });
    // A search admitted but not started yet holds a dollar of the month, as admission counts it.
    await memory.budgetRepository.opened(
      LineSearchBudget.open({
        lineId: STATION.lineId,
        workspaceId: STATION.workspaceId,
        teamId: STATION.teamId,
        at: now,
      }).admit(
        {
          searchId: SearchId.of('search_admitted'),
          ceiling: Money.of(1, 'USD'),
          pool: 'search',
          admittedAt: now,
        },
        STATION.stationId,
        monthCeilingsOf(policy, Money.none('USD')),
        NO_SPENDING,
      ),
    );

    expect(await asked()).toMatchObject({
      code: 'monthly-ceiling',
      reason: expect.stringContaining(
        `This search needs ${needs.toFixed(2)} USD, but the line's searches have ${(needs - 1).toFixed(2)} USD`,
      ) as unknown,
    });

    memory.budgets.clear();

    // What second judgings hold returns with their verdicts, so no ceiling is to be raised: found by readiness, or only when the search is let in.
    const holding = {
      secondJudgingsOut: async () =>
        Array.from({ length: 20 }, (_, at) => ({
          runId: RunId.of(`judged_${at}`),
          searchId: null,
        })),
    };
    const none = memory.judgings;
    const awaitsVerdicts = {
      code: 'monthly-ceiling',
      reason: `This search needs ${needs.toFixed(2)} USD, but the month has ${(needs - 3).toFixed(2)} USD of ${needs.toFixed(2)} USD left while it keeps room for judging replays a second time. The part of that room that judging does not use comes back once the verdicts are in, within 2 days. Please ask for the search again then.`,
    };

    memory.judgings = holding;
    expect(await asked()).toMatchObject(awaitsVerdicts);
    memory.judgings = none;
    memory.beforeMonthLock = async () => {
      memory.judgings = holding;
    };
    expect(await asked()).toMatchObject(awaitsVerdicts);
    memory.judgings = none;
    memory.budgets.clear();

    // With the month spent, the refusal still names the smallest plan, not the line's 10 USD setting.
    await memory.searchRepository.add(
      finished('search_spent', needs).picked({
        outcome: 'declined',
        reason: 'no-candidate',
      }),
    );

    expect(await asked()).toMatchObject({
      code: 'monthly-ceiling',
      reason: expect.stringContaining(
        `This search needs ${needs.toFixed(2)} USD, but the line's searches have 0.00 USD`,
      ) as unknown,
    });

    // Readiness alone answers the month, after what else holds the search back, and never quotes the line's 10 USD setting.
    suppliers.dispatch.invalidAgent = {
      field: 'harness',
      reason: 'is unknown',
    };

    const withoutAgent = await asked({ mode: 'search' });

    expect(withoutAgent).toMatchObject({ code: 'no-agent' });
    expect(withoutAgent).not.toMatchObject({
      reason: expect.stringContaining('needs 10.00 USD') as unknown,
    });

    suppliers.dispatch.invalidAgent = null;

    policy = policyOf({
      ceilingSized: true,
      monthlyCeiling: 2 * needs,
      iterations: 3,
    });

    expect(await asked()).toMatchObject({ outcome: 'started', iterations: 1 });
  });

  it('refuses a test the ceiling cannot answer at what the live config costs a run, naming the ceiling it needs', async () => {
    const live = candidateOf(
      'live',
      'candidate_live',
      JUDGE,
      'npm test',
      LIVE_FINGERPRINT,
    );
    const replayed = replayedAs(
      Replay.start({
        judge: A_TEAM_JUDGE,
        id: ReplayId.of('replay_pricey'),
        set: aSet(10).snapshot,
        candidate: live.asReplayed,
        baseline: true,
        ceiling: Money.ceiling(100, 'USD'),
        at: NOW,
        by: BY,
      }),
      (original) => (original.endsWith('1') ? 'completed' : 'failed'),
      3,
    );

    await memory.candidateRepository.add(live);
    await memory.replayRepository.add(replayed);

    const outcome = await asked();

    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'ceiling-too-low',
    });
    const reason = outcome.outcome === 'refused' ? outcome.reason : '';
    expect(reason).toMatch(
      /A run of the live config cost about 3\.00 USD when it was last replayed\. The search compares the change with the live config on at least \d+ searched tasks; that needs a search ceiling of about \d+\.\d\d USD; the ceiling is 10\.00 USD\./,
    );
    // The policy's 50 USD month cannot hold that ceiling either: one refusal names both (DOP-54).
    expect(reason).toMatch(
      /This month the line committed 0\.00 USD of its 50\.00 USD monthly_ceiling, so raise monthly_ceiling to at least \d+\.\d\d USD too\.$/,
    );

    // A month with too little left names the month too, so a person does not raise the ceiling and then meet a month refusal.
    policy = policyOf({ monthlyCeiling: 10, ceiling: 10 });
    await memory.searchRepository.add(
      finished('search_spent', 5).picked({
        outcome: 'declined',
        reason: 'no-candidate',
      }),
    );

    expect(await asked()).toMatchObject({
      code: 'ceiling-too-low',
      reason: expect.stringMatching(
        /that needs a search ceiling of about (\d+\.\d\d) USD; .*This month the line committed 5\.00 USD of its 10\.00 USD monthly_ceiling, so raise monthly_ceiling to at least \d+\.\d\d USD too\.$/,
      ) as unknown,
    });
  });

  it('refuses a station whose judge disagrees with itself, with how often it agreed and the claims that changed most', async () => {
    scoring = JUDGED;
    await judgedTwice((place) => [place !== 0, place >= 5]);

    expect(await asked()).toMatchObject({
      outcome: 'refused',
      code: 'judge-unstable',
      reason:
        'The station’s judge gave different verdicts for the same run. Calibration judged 20 runs twice, and the two verdicts agreed for 15 of them (75%). Spotlight needs at least 80%. The claims whose result changed most between the two verdicts: “It keeps the order of the jobs.” in 5 runs; “It drains the queue without dropping a job.” in 1 run. Make the judge’s claims more specific.',
    });
  });

  it('refuses before spending anything when the line was not applied from its declared source, naming what differs', async () => {
    drift = {
      kind: 'drifted',
      repository: 'acme/platform',
      path: 'teams/core/delivery.tf',
      fields: ['prompt', 'judge.claims'],
    };

    expect(await asked()).toEqual({
      outcome: 'refused',
      code: 'source-drifted',
      reason:
        'The station’s source file doesn’t match its live configuration. Spotlight can’t apply the change as tested. In teams/core/delivery.tf on the default branch of acme/platform, `prompt`, `judge.claims` differ from the live config. Apply the line from its declared source or update the source to match the repository and file you use.',
    });
    expect(await memory.searchRepository.ofStation(STATION.stationId)).toEqual(
      [],
    );

    drift = {
      kind: 'unwritable',
      repository: 'acme/platform',
      path: 'teams/core/delivery.tf',
      reason: 'The resource has no station block with key "build".',
    };

    expect(await asked()).toMatchObject({
      code: 'source-drifted',
      reason: expect.stringContaining(
        'Spotlight can’t apply the change as tested, because it can’t edit the station in teams/core/delivery.tf on the default branch of acme/platform: The resource has no station block with key "build".',
      ) as unknown,
    });

    drift = { kind: 'unknown' };

    expect(await asked()).toMatchObject({ outcome: 'started' });
  });

  it.each([
    ['a change', {}],
    ['an ask', { mode: 'search' as const, name: 'pattern-p2', fields: {} }],
  ])(
    'refuses %s for a running search too when the line was not applied from its declared source, and counts nothing',
    async (kind, over) => {
      await asked({ mode: 'search', name: 'first' });
      if (kind === 'an ask') {
        unchanged();
      }

      const before = memory.schedules.get(STATION.stationId.value);

      drift = {
        kind: 'drifted',
        repository: 'acme/platform',
        path: 'teams/core/delivery.tf',
        fields: ['prompt'],
      };

      expect(await asked(over)).toMatchObject({ code: 'source-drifted' });
      expect(memory.schedules.get(STATION.stationId.value)).toEqual(before);

      drift = { kind: 'matches' };

      expect(await asked(over)).toMatchObject({ outcome: 'joined' });
    },
  );

  it('refuses while a config pull request of the station is open, or the last search has not given its result', async () => {
    await pullRequests.add(
      ConfigPullRequest.pick({
        id: ConfigPullRequestId.of('pull_1'),
        searchId: SearchId.of('search_earlier'),
        candidateId: CandidateId.of('candidate_one'),
        station: STATION,
        stationKey: 'build',
        candidateName: CandidateName.rehydrate('one'),
        lineKey: 'delivery',
        source: {
          repository: Repository.of('acme/platform'),
          path: 'teams/core/delivery.tf',
        },
        at: NOW,
        by: BY,
      }),
    );

    expect(await asked()).toMatchObject({ code: 'pull-request-open' });

    pullRequests.stored.clear();
    await memory.searchRepository.add(finished('search_earlier', 0));

    expect(await asked()).toMatchObject({ code: 'result-pending' });
  });

  it('reads the runs people accepted once for several asks at a station in a row, also when it refuses each', async () => {
    const judged = new FakeJudgedRuns();
    const read: string[] = [];
    const evidenceOf = judged.of.bind(judged);
    judged.of = (run) => {
      read.push(run.value);
      return evidenceOf(run);
    };
    const service = tests(judged);

    policy = policyOf({ monthlyCeiling: 10, ceiling: 10 });
    await memory.searchRepository.add(
      finished('search_spent', 5).picked({
        outcome: 'declined',
        reason: 'no-candidate',
      }),
    );

    expect(await asked({}, service)).toMatchObject({ code: 'monthly-ceiling' });
    expect(read.length).toBeGreaterThan(0);

    read.length = 0;
    expect(await asked({}, service)).toMatchObject({ code: 'monthly-ceiling' });
    expect(read).toEqual([]);
  });

  it('reads each accepted run once for an ask that starts, though it looks twice', async () => {
    const judged = new FakeJudgedRuns();
    const read: string[] = [];
    const evidenceOf = judged.of.bind(judged);

    judged.of = (run) => {
      read.push(run.value);
      return evidenceOf(run);
    };

    expect(await asked({}, tests(judged))).toMatchObject({
      outcome: 'started',
    });
    expect(read).toHaveLength(10);
  });

  describe('asked again after a refusal, once a run people accepted changed', () => {
    const refusedBefore = async () => {
      const judged = new FakeJudgedRuns();
      const service = tests(judged);

      policy = policyOf({ monthlyCeiling: 10, ceiling: 10 });
      await memory.searchRepository.add(
        finished('search_spent', 5).picked({
          outcome: 'declined',
          reason: 'no-candidate',
        }),
      );
      expect(await asked({}, service)).toMatchObject({
        code: 'monthly-ceiling',
      });
      expect(questionPinned()).toBeNull();
      policy = policyOf({ monthlyCeiling: 1_000 });

      return { judged, service };
    };

    it('starts on what the judge asks now, and reads each accepted run once for it', async () => {
      const { judged, service } = await refusedBefore();
      const read: string[] = [];
      const evidenceOf = judged.of.bind(judged);

      handsOver(judged, 'accepted_original_0');
      judged.of = (run) => {
        read.push(run.value);
        return evidenceOf(run);
      };
      now = later(1_000);

      expect(await asked({}, service)).toMatchObject({ outcome: 'started' });
      expect(questionPinned()).toBe('handover');
      expect(read).toHaveLength(new Set(read).size);
      expect(read).toHaveLength(10);
    });

    it('never starts on an answer that a refused ask went by, also when the set is in use by then', async () => {
      const judged = new FakeJudgedRuns();
      const service = tests(judged);
      const [stored] = memory.sets.values();

      handsOver(judged, 'accepted_original_0');
      policy = policyOf({ monthlyCeiling: 10, ceiling: 10 });
      await memory.searchRepository.add(
        finished('search_spent', 5).picked({
          outcome: 'declined',
          reason: 'no-candidate',
        }),
      );
      expect(await asked({}, service)).toMatchObject({
        code: 'monthly-ceiling',
      });
      expect(memory.sets.get(stored.id.value)).toBe(stored);

      judged.unchanged.clear();
      policy = policyOf({ monthlyCeiling: 1_000 });
      now = later(60 * 60 * 1_000);
      await memory.replayRepository.add(aReplay());

      expect(await asked({}, service)).toMatchObject({ outcome: 'started' });
      expect(questionPinned()).toBeNull();
    });

    it('does not start when the accepted runs no longer give the judge anything', async () => {
      const { judged, service } = await refusedBefore();

      for (const { reference } of [...memory.sets.values()][0].entries) {
        judged.unchanged.add(reference.run.value);
      }
      now = later(1_000);

      expect(await asked({}, service)).toMatchObject({ outcome: 'refused' });
      expect(searches().map((each) => each.id.value)).toEqual(['search_spent']);
    });
  });

  it('refuses once one more search could pass the monthly ceiling, and after 3 requests a day', async () => {
    policy = policyOf({ monthlyCeiling: 10, ceiling: 10 });
    await memory.searchRepository.add(
      finished('search_spent', 5).picked({
        outcome: 'declined',
        reason: 'no-candidate',
      }),
    );

    expect(await asked()).toMatchObject({ code: 'monthly-ceiling' });

    memory.searches.clear();
    policy = policyOf();

    const schedule = memory.schedules.get(STATION.stationId.value);

    await memory.scheduleRepository.save(
      present(schedule)
        .requested(joinOf('a'))
        .requested(joinOf('b'))
        .requested(joinOf('c')),
    );

    expect(await asked()).toMatchObject({
      code: 'request-limit',
      reason:
        'The station took the most requested tests for today. Maximum requests a day: 3. The count resets at 2026-10-02 00:00 UTC. To allow more, set requests_per_day in the search block of the station or of the line in Terraform.',
    });
  });

  it('counts a running search once a day: a change that joins it after the requests of the day takes no other (DOP-12)', async () => {
    await asked({ mode: 'search' });
    policy = policyOf({ requestsPerDay: 1 });

    expect(
      await asked({ name: 'second', requester: UserId.of('user_other') }),
    ).toMatchObject({ outcome: 'joined' });
    expect(
      memory.schedules.get(STATION.stationId.value)?.requests?.counted,
    ).toHaveLength(1);
  });

  it('refuses a change to a running search it did not count today after the requests of the day, and says when the count resets', async () => {
    await asked({ mode: 'search' });
    policy = policyOf({ requestsPerDay: 1 });

    const schedule = memory.schedules.get(STATION.stationId.value);

    await memory.scheduleRepository.save(
      present(schedule)
        .refunded(() => true)
        .requested(joinOf('other')),
    );

    expect(
      await asked({ name: 'second', requester: UserId.of('user_other') }),
    ).toEqual({
      outcome: 'refused',
      code: 'request-limit',
      reason:
        'The station took the most requested tests for today. Maximum requests a day: 1. The count resets at 2026-10-02 00:00 UTC. To allow more, set requests_per_day in the search block of the station or of the line in Terraform.',
    });
  });

  it('takes as many requests a day as the search of the station allows', async () => {
    const schedule = memory.schedules.get(STATION.stationId.value);

    await memory.scheduleRepository.save(
      present(schedule)
        .requested(joinOf('a'))
        .requested(joinOf('b'))
        .requested(joinOf('c')),
    );
    policy = policyOf({ requestsPerDay: 4 });

    expect(await asked()).toMatchObject({ outcome: 'started' });
  });

  it('takes none of the day’s requests for a pattern search that only proposes a change for a canary (DOP-12)', async () => {
    unchanged();

    const schedule = memory.schedules.get(STATION.stationId.value);
    const full = present(schedule)
      .requested(joinOf('a'))
      .requested(joinOf('b'))
      .requested(joinOf('c'));

    await memory.scheduleRepository.save(full);

    expect(
      await asked({
        mode: 'search',
        name: 'pattern-unused-skill',
        fields: {},
        requester: null,
        pattern: PatternAim.of({
          code: '{"mode":"unused-skill"}',
          shows: 'The skill review is never used',
          gate: 'no',
          proof: 'canary',
          tasks: [],
          runs: [],
        }),
      }),
    ).toMatchObject({ outcome: 'started' });
    expect(
      memory.schedules.get(STATION.stationId.value)?.requests?.counted,
    ).toEqual(full.requests?.counted);
  });

  describe('a station whose replays do not track live work (R11-P2-61)', () => {
    // Refused off-live, as a strict calibration would, unless replays need not be trusted.
    const offLive = (readiness: CheckSearchReadiness): CheckSearchReadiness => {
      const check = readiness.check.bind(readiness);

      readiness.check = async (input) =>
        input.aim?.replaysUntrusted === true
          ? check(input)
          : {
              kind: 'skip',
              reason: 'replay-off-live',
              checkAfter: later(DAY),
              warning: null,
              claimFlips: [],
              shortfall: null,
              setTasks: null,
              liveRuns: null,
              control: null,
              month: null,
            };

      return readiness;
    };

    const patternAsk = (pattern: PatternAim) => ({
      mode: 'search' as const,
      name: 'pattern-at-off-live-station',
      fields: {},
      requester: null,
      pattern,
    });

    beforeEach(() => {
      readinessOf = offLive;
    });

    afterEach(() => {
      readinessOf = (readiness) => readiness;
    });

    it('proposes the removal of an unused skill for a canary of live work', async () => {
      liveBlock = { ...liveBlock, skills: ['deploy-runbook'] };
      unchanged();

      expect(
        await asked(
          patternAsk(
            PatternAim.of({
              code: '{"mode":"unused-skill"}',
              shows: 'The skill deploy-runbook is never read',
              gate: 'no',
              proof: 'canary',
              tasks: [],
              runs: [],
              unused: [{ part: 'skill', name: 'deploy-runbook' }],
            }),
          ),
        ),
      ).toMatchObject({ outcome: 'started' });

      const [search] = searches();

      expect(search.aim).toMatchObject({
        proof: 'canary',
        replaysUntrusted: true,
      });
    });

    it('does not go on to remove an unused skill when the search keeps the skills', async () => {
      policy = policyOf({ keep: ['skills'] });
      liveBlock = { ...liveBlock, skills: ['deploy-runbook'] };
      unchanged();

      expect(
        await asked(
          patternAsk(
            PatternAim.of({
              code: '{"mode":"unused-skill"}',
              shows: 'The skill deploy-runbook is never read',
              gate: 'no',
              proof: 'canary',
              tasks: [],
              runs: [],
              unused: [{ part: 'skill', name: 'deploy-runbook' }],
            }),
          ),
        ),
      ).toMatchObject({ outcome: 'refused', code: 'replay-off-live' });
      expect(searches()).toEqual([]);
    });

    it('refuses removing an unused part the live config no longer has, whatever the newest run had (R11-P1-73)', async () => {
      unchanged();

      expect(
        await asked(
          patternAsk(
            PatternAim.of({
              code: '{"mode":"unused-skill"}',
              shows: 'The tool checks never runs',
              gate: 'no',
              proof: 'canary',
              tasks: [],
              runs: [],
              unused: [{ part: 'tool', name: 'checks' }],
            }),
          ),
        ),
      ).toMatchObject({ outcome: 'refused', code: 'pattern-parts-removed' });
      expect(searches()).toEqual([]);
    });

    it('still refuses a fix that is not low risk', async () => {
      unchanged();

      expect(
        await asked(
          patternAsk(
            PatternAim.of({
              code: '{"mode":"failing-tool-call","failure":"f"}',
              shows: 'The run calls bash, and the call fails',
              gate: 'no',
              proof: 'canary',
              tasks: [],
              runs: [],
            }),
          ),
        ),
      ).toMatchObject({ outcome: 'refused', code: 'replay-off-live' });
      expect(searches()).toEqual([]);
    });
  });

  describe('a cost pattern, which steps down the cost ladder (R11-P2-75)', () => {
    const costAsk = {
      mode: 'search' as const,
      name: 'pattern-cost',
      fields: {},
      requester: null,
      pattern: PatternAim.of({
        code: '{"detector":"cost-outlier"}',
        shows: 'Runs cost more than they used to',
        gate: 'yes',
        tasks: [0, 1, 2, 3].map((at) => TaskId.of(`task_${at}`)),
        runs: [],
        lowersCost: true,
      }),
    };

    beforeEach(() => {
      liveBlock = {
        ...liveBlock,
        harness: 'claude-code',
        model: 'opus',
        effort: 'high',
      };
      harnessModels = [
        'claude-opus-5-5',
        'claude-sonnet-5-5',
        'claude-haiku-5-5',
        'claude-haiku-4-5-20251001',
      ];
    });

    it('plans one iteration with a candidate per cheaper model the harness runs, cheapest first', async () => {
      unchanged();

      expect(await asked(costAsk)).toMatchObject({ outcome: 'started' });

      const [search] = searches();

      expect(search.aim?.ladder).toEqual([
        'claude-haiku-5-5',
        'claude-sonnet-5-5',
      ]);
      expect(search.budget.iterations).toBe(1);
      expect(search.budget.perIteration).toBe(2);
    });

    it('steps down no ladder when the search keeps the model, and searches the other fields', async () => {
      policy = policyOf({ keep: ['model'] });
      unchanged();

      expect(await asked(costAsk)).toMatchObject({ outcome: 'started' });

      const [search] = searches();

      expect(search.aim?.stepsDownTheLadder).toBe(false);
      expect(search.keep).toEqual(['model']);
      expect(search.budget.iterations).toBe(policy.iterations ?? 3);
    });

    it('searches as before where the harness runs no cheaper model', async () => {
      unchanged();
      harnessModels = ['claude-opus-5-5'];

      expect(await asked(costAsk)).toMatchObject({ outcome: 'started' });

      const [search] = searches();

      expect(search.aim?.stepsDownTheLadder).toBe(false);
      expect(search.budget.iterations).toBe(policy.iterations ?? 3);
    });
  });

  describe('a pattern too rare to gate on new tasks in time (DOP-59)', () => {
    const rareAsk = {
      mode: 'search' as const,
      name: 'pattern-rare',
      fields: {},
      requester: null,
      pattern: PatternAim.of({
        code: '{"mode":"failing-tool-call","failure":"f"}',
        shows: 'The run calls bash, and the call fails',
        gate: 'yes',
        tasks: [0, 1, 2, 3].map((at) => TaskId.of(`task_${at}`)),
        runs: [],
        recent: { tasks: 7, days: 30 },
      }),
    };

    it('starts a replay search whose seed classes the pattern first, gating on no new tasks', async () => {
      unchanged();

      expect(await asked(rareAsk)).toMatchObject({ outcome: 'started' });

      const [search] = searches();

      expect(search.aim).toMatchObject({ proof: 'replay', quiet: true });
      expect(search.gate).toBeNull();
      expect(search.spendPool).toBe('search');
    });

    it('proposes a change for a canary, as before, when no replay search could start for the day’s requests', async () => {
      unchanged();

      const schedule = memory.schedules.get(STATION.stationId.value);

      await memory.scheduleRepository.save(
        present(schedule)
          .requested(joinOf('a'))
          .requested(joinOf('b'))
          .requested(joinOf('c')),
      );

      expect(await asked(rareAsk)).toMatchObject({ outcome: 'started' });

      const [search] = searches();

      expect(search.aim?.provesOnCanary).toBe(true);
      expect(search.aim?.reproduction).toBeNull();
      expect(search.spendPool).toBe('canary');
    });

    it('starts a replay search when the set can take in the pattern’s tasks by its second look, though not by its first', async () => {
      unchanged();

      const judged = new FakeJudgedRuns();
      const evidenceOf = judged.of.bind(judged);
      const tasks = [0, 1, 2, 3].map((at) => `task_new_${at}`);
      const seen = new Set<string>();

      suppliers.trialableRuns.recent = tasks.map(ranOnce);
      for (const task of tasks) {
        suppliers.insights.acceptedLater.set(
          `run_of_${task}`,
          `accepted_${task}`,
        );
        judged.unchanged.add(`accepted_${task}`);
      }
      judged.of = async (run) => {
        const evidence = await evidenceOf(run);

        // Its change reaches the journal just after it was first read.
        if (seen.has(run.value)) {
          judged.unchanged.delete(run.value);
          return evidenceOf(run);
        }
        seen.add(run.value);
        return evidence;
      };

      expect(
        await asked(
          {
            ...rareAsk,
            pattern: PatternAim.of({
              code: 'code',
              shows: 'Agents polish out of order',
              gate: 'yes',
              tasks: tasks.map((each) => TaskId.of(each)),
              runs: [],
              recent: { tasks: 7, days: 30 },
            }),
          },
          tests(judged),
        ),
      ).toMatchObject({ outcome: 'started' });
      expect(searches()[0]?.aim?.provesOnCanary).toBe(false);
    });

    it('proposes a change for a canary when the set could not take in any of the pattern’s tasks', async () => {
      unchanged();

      expect(
        await asked({
          ...rareAsk,
          pattern: PatternAim.of({
            code: 'code',
            shows: 'Agents polish out of order',
            gate: 'yes',
            tasks: [TaskId.of('task_unreplayed')],
            runs: [],
            recent: { tasks: 7, days: 30 },
          }),
        }),
      ).toMatchObject({ outcome: 'started' });
      expect(searches()[0]?.aim?.provesOnCanary).toBe(true);
    });

    it('proposes a change for a canary when the set has no room for the pattern’s tasks', async () => {
      await withNoRoomFor('task_unreplayed');
      unchanged();

      expect(
        await asked({
          ...rareAsk,
          pattern: PatternAim.of({
            code: 'code',
            shows: 'Agents polish out of order',
            gate: 'yes',
            tasks: [TaskId.of('task_unreplayed')],
            runs: [],
            recent: { tasks: 7, days: 30 },
          }),
        }),
      ).toMatchObject({ outcome: 'started' });
      expect(searches()[0]?.aim?.provesOnCanary).toBe(true);
    });
  });

  describe('a refused ask for a pattern whose tasks the replay set does not hold', () => {
    const TASKS = ['task_new_0', 'task_new_1', 'task_new_2', 'task_new_3'];
    const askFor = (tasks: readonly string[]) => ({
      mode: 'search' as const,
      name: 'pattern-polish',
      fields: {},
      requester: null,
      pattern: PatternAim.of({
        code: 'code',
        shows: 'Agents polish out of order',
        gate: 'yes',
        tasks: tasks.map((each) => TaskId.of(each)),
        runs: [],
      }),
    });
    const ran = (tasks: readonly string[]) => {
      for (const task of tasks) {
        suppliers.insights.acceptedLater.set(
          `run_of_${task}`,
          `accepted_${task}`,
        );
      }

      return tasks.map(ranOnce);
    };
    const stored = () => [...memory.sets.values()][0];
    const newTasksStored = () =>
      stored()
        .entries.map((each) => each.taskId.value)
        .filter((each) => each.startsWith('task_new'))
        .sort();

    beforeEach(async () => {
      unchanged();
      policy = policyOf({ monthlyCeiling: 10, ceiling: 10 });
      await memory.searchRepository.add(
        finished('search_spent', 5).picked({
          outcome: 'declined',
          reason: 'no-candidate',
        }),
      );
    });

    it('leaves the pattern’s tasks in the set, so several asks add up', async () => {
      await withSet(aSet(REPLAY_SET_SIZE));
      suppliers.trialableRuns.recent = ran(TASKS);

      expect(await asked(askFor(TASKS.slice(0, 2)))).toMatchObject({
        code: 'monthly-ceiling',
      });
      expect(newTasksStored()).toEqual(TASKS.slice(0, 2));

      expect(await asked(askFor(TASKS.slice(2)))).toMatchObject({
        code: 'monthly-ceiling',
      });
      expect(newTasksStored()).toEqual(TASKS);
    });

    it('stores what the judge asks now, never what an earlier ask remembered', async () => {
      const judged = new FakeJudgedRuns();
      const service = tests(judged);

      expect(await asked(askFor(['task_0']), service)).toMatchObject({
        code: 'monthly-ceiling',
      });
      expect(questionPinned()).toBeNull();

      handsOver(judged, 'accepted_original_0');
      suppliers.trialableRuns.recent = ran(TASKS);
      now = later(1_000);

      expect(await asked(askFor(TASKS), service)).toMatchObject({
        code: 'monthly-ceiling',
      });
      expect(newTasksStored()).toEqual(TASKS);
      expect(questionPinned()).toBe('handover');
    });

    it('saves nothing and reads nothing more where the set holds them already', async () => {
      const judged = new FakeJudgedRuns();
      const service = tests(judged);
      const read: string[] = [];
      const evidenceOf = judged.of.bind(judged);

      judged.of = (run) => {
        read.push(run.value);
        return evidenceOf(run);
      };
      suppliers.trialableRuns.recent = ran(TASKS);
      await asked(askFor(TASKS), service);

      const before = stored();

      read.length = 0;
      now = later(1_000);

      expect(await asked(askFor(TASKS), service)).toMatchObject({
        code: 'monthly-ceiling',
      });
      expect(read).toEqual([]);
      expect(stored()).toBe(before);
    });

    it('is refused as before when the set cannot be saved, and writes that down', async () => {
      suppliers.trialableRuns.recent = ran(TASKS);
      memory.setRepository.save = async () => {
        throw new Error('the database is gone');
      };

      expect(await asked(askFor(TASKS))).toMatchObject({
        code: 'monthly-ceiling',
      });
      expect(warned).toEqual([
        expect.objectContaining({ setId: stored().id.value }),
      ]);
      expect(newTasksStored()).toEqual([]);
    });

    it('gives a calibration the pattern’s older tasks people sent back, which it lacks otherwise', async () => {
      const judged = new FakeJudgedRuns();
      const service = tests(judged);
      const older = [...TASKS, 'task_new_4'];
      const runs = ran(older);

      standard = CalibrationStandard.of({});
      replayChecked();
      await memory.candidateRepository.add(candidateOf('live'));
      await withSet(aSet(REPLAY_SET_SIZE));
      // Too old for a plain refresh to see.
      Object.assign(suppliers.trialableRuns, {
        recentAt: async (
          _workspace: unknown,
          _station: unknown,
          most: number,
        ) => (most > REPLAY_SET_PICKED_FROM ? runs : []),
      });
      for (const { runId } of runs) {
        suppliers.corrections.corrected.add(runId.value);
        handsOver(judged, `accepted_${runId.value.replace('run_of_', '')}`);
      }
      for (const { reference } of stored().entries) {
        handsOver(judged, reference.run.value);
      }

      const calibrations = calibrationsFor(
        memory,
        suppliers,
        standard,
        refreshingFor(
          memory,
          suppliers,
          suppliers.insights,
          new FakePulledChanges(),
          judged,
        ),
      );

      expect(await calibrations.start(stored(), BY)).toMatchObject({
        outcome: 'too-few-sent-back',
        sentBack: 0,
      });
      expect(await asked(askFor(older), service)).toMatchObject({
        outcome: 'refused',
      });
      expect(await calibrations.start(stored(), BY)).toMatchObject({
        outcome: 'started',
      });
    });
  });

  describe('a pattern whose tasks the replay set does not hold (DOP-46)', () => {
    const patternAsk = {
      mode: 'search' as const,
      name: 'pattern-polish',
      fields: {},
      requester: null,
      pattern: PatternAim.of({
        code: 'code',
        shows: 'Agents polish out of order',
        gate: 'yes',
        tasks: [TaskId.of('task_unreplayed')],
        runs: [],
      }),
    };

    it('first replays the pattern’s tasks a borderline reading of a full set did not read, and then starts', async () => {
      const live = candidateOf(
        'live',
        'candidate_live',
        null,
        null,
        LIVE_FINGERPRINT,
      );
      const tasks = [0, 1, 2, 3].map((at) => `task_new_${at}`);
      const ask = {
        ...patternAsk,
        pattern: PatternAim.of({
          code: 'code',
          shows: 'Agents polish out of order',
          gate: 'yes',
          tasks: tasks.map((each) => TaskId.of(each)),
          runs: [],
        }),
      };
      const growths = () =>
        [...memory.replays.values()].filter((each) => each.grows !== null);

      unchanged();
      standard = CalibrationStandard.of({});
      policy = policyOf({ ceiling: 200, monthlyCeiling: 1_000 });
      replayChecked();
      await withSet(aSet(REPLAY_SET_SIZE));
      suppliers.trialableRuns.recent = tasks.map(ranOnce);
      for (const task of tasks) {
        suppliers.insights.acceptedLater.set(
          `run_of_${task}`,
          `accepted_${task}`,
        );
      }
      await memory.candidateRepository.add(live);
      await memory.replayRepository.add(
        replayedAs(
          aReplay({
            id: 'replay_calibration',
            count: REPLAY_SET_SIZE,
            candidate: live,
            repeats: 2,
          }),
          () => 'completed',
        ),
      );
      await memory.calibrationRepository.add(
        StationCalibration.measured({
          station: STATION,
          setId: aSet().id,
          fingerprint: LIVE_FINGERPRINT,
          rubricVersion: null,
          replayId: ReplayId.of('replay_calibration'),
          figures: figuresOf({
            runs: 20,
            succeeded: 13,
            pairedTasks: 10,
            uncorrectedTasks: 10,
            discordantTasks: 1,
          }),
          at: NOW,
        }),
      );

      expect(await asked(ask)).toMatchObject({ code: 'calibrating' });

      const [growth] = growths();

      expect(growth.runSubset?.map((each) => each.value).sort()).toEqual(
        tasks.map((each) => `run_of_${each}`),
      );

      await memory.replayRepository.save(replayedAs(growth, () => 'completed'));
      now = later(60 * 60 * 1_000);

      expect(await asked(ask)).toMatchObject({ outcome: 'started' });
      expect(growths()).toHaveLength(1);
    });

    const heldByEarlier = () =>
      memory.replayRepository.add(
        aReplay({ searchId: SearchId.of('search_earlier') }),
      );

    it('is refused as in use, naming the search, while an earlier search’s replay still holds the set', async () => {
      await heldByEarlier();
      suppliers.trialableRuns.recent = [ranOnce('task_unreplayed')];
      unchanged();

      expect(await asked(patternAsk)).toEqual({
        outcome: 'refused',
        code: 'replay-set-in-use',
        reason:
          'The replay set of the station is still in use by search search_earlier, so it cannot take in the pattern’s tasks yet. Once the search lets go of the set, a line that searches by itself asks for the search again; otherwise, file the pattern again then.',
      });
    });

    it('is refused as unreplayable while the set is held when none of its tasks ran at the station', async () => {
      await heldByEarlier();
      unchanged();

      expect(await asked(patternAsk)).toMatchObject({
        outcome: 'refused',
        code: 'pattern-tasks-unreplayable',
      });
    });

    it('is refused as unreplayable once the set is free and still holds none of them', async () => {
      unchanged();

      expect(await asked(patternAsk)).toMatchObject({
        outcome: 'refused',
        code: 'pattern-tasks-unreplayable',
      });
    });

    it('is refused for want of room, not as unreplayable, when the set is full and one of its tasks can be replayed', async () => {
      await withNoRoomFor('task_unreplayed');
      unchanged();

      expect(await asked(patternAsk)).toEqual({
        outcome: 'refused',
        code: 'pattern-tasks-without-room',
        reason:
          'The station’s replay set has no room for the pattern’s tasks right now.',
      });
    });

    it('is told to ask again, not that the set has no room, when the set kept changing and was never refreshed', async () => {
      suppliers.trialableRuns.recent = [ranOnce('task_unreplayed')];
      suppliers.insights.acceptedLater.set(
        'run_of_task_unreplayed',
        'accepted_unreplayed',
      );
      unchanged();

      // Another refresh changes the set between any two looks at it.
      let version = 0;

      for (const set of memory.sets.values()) {
        Object.defineProperty(set, 'version', { get: () => (version += 1) });
      }

      expect(await asked(patternAsk)).toMatchObject({
        outcome: 'refused',
        code: 'search-running',
        reason: expect.stringContaining('changed while') as unknown,
      });
    });
  });

  it('proposes a change for a canary from the canary ceiling once the searches spent the month (DOP-14)', async () => {
    policy = policyOf({ monthlyCeiling: 10, ceiling: 10 });
    await memory.searchRepository.add(
      finished('search_spent', 5).picked({
        outcome: 'declined',
        reason: 'no-candidate',
      }),
    );

    const forCanary = (canaryMonthlyCeiling?: number) => {
      policy = policyOf({
        monthlyCeiling: 10,
        ceiling: 10,
        canaryMonthlyCeiling,
      });

      return asked({
        mode: 'search',
        name: 'pattern-unused-skill',
        fields: {},
        requester: null,
        pattern: PatternAim.of({
          code: '{"mode":"unused-skill"}',
          shows: 'The skill review is never used',
          gate: 'no',
          proof: 'canary',
          tasks: [],
          runs: [],
        }),
      });
    };

    expect(await asked()).toMatchObject({
      code: 'monthly-ceiling',
      reason: expect.stringContaining(
        '; raise monthly_ceiling to at least',
      ) as unknown,
    });

    unchanged();

    expect(await forCanary(5)).toMatchObject({
      code: 'monthly-ceiling',
      reason: expect.stringContaining(
        'raise canary_monthly_ceiling to at least',
      ) as unknown,
    });
    expect(await forCanary()).toMatchObject({ outcome: 'started' });
  });

  describe('a scheduled search at the station (DOP-34)', () => {
    const canaryAsk = {
      mode: 'search' as const,
      name: 'pattern-unused-skill',
      fields: {},
      requester: null,
      pattern: PatternAim.of({
        code: '{"mode":"unused-skill"}',
        shows: 'The skill review is never used',
        gate: 'no',
        proof: 'canary',
        tasks: [],
        runs: [],
      }),
    };
    const scheduled = (seeded: boolean): Search => {
      const search = aSearch({
        id: 'search_scheduled',
        set: aSet(10),
        calibrates: true,
      });

      if (!seeded) {
        return search;
      }

      const searching = search.recordReplayEndState(
        ReplayId.of('replay_seed'),
        'finished',
        { spent: Money.of(1, 'USD'), unpriced: 0 },
        NOW,
        searchRunIds(),
        true,
      );

      searching.pullEvents();

      return searching;
    };

    it('keeps a pattern’s search waiting while its seed measures the calibration', async () => {
      await memory.searchRepository.add(scheduled(false));
      unchanged();

      expect(await asked(canaryAsk)).toMatchObject({
        outcome: 'refused',
        code: 'calibrating',
      });
      expect(searches().map((each) => each.current)).toEqual(['seeding']);
    });

    it('gives the station to a pattern’s search once calibrated: it stops as superseded, its run cancelled, and the pattern’s search starts', async () => {
      await memory.searchRepository.add(scheduled(true));
      unchanged();

      expect(await asked(canaryAsk)).toMatchObject({ outcome: 'started' });

      const [superseded, started] = searches();

      expect(superseded.stopReason).toBe('superseded');
      expect(suppliers.dispatch.cancelledSearchRuns).toEqual(['search_run_1']);
      expect(started.isActive).toBe(true);
      expect(started.asks.map((each) => each.name.value)).toEqual([
        'pattern-unused-skill',
      ]);
    });

    it('answers a person’s own fix that was sent twice at once with the same answer, and starts one search', async () => {
      policy = policyOf({ monthlyCeiling: 1_000 });
      await memory.searchRepository.add(scheduled(true));

      const { locked } = memory.searchRepository;
      const fix = {
        pattern: PatternAim.of({
          code: 'cat-missing-path',
          shows: 'The run calls cat on a path that is not there',
          gate: 'yes',
          tasks: [0, 1, 2, 3].map((at) => TaskId.of(`task_${at}`)),
          runs: [],
        }),
      };
      const answers: StationChangeTestOutcome[] = [];

      Object.assign(memory.searchRepository, {
        locked: async (id: SearchId) => {
          Object.assign(memory.searchRepository, { locked });
          answers.push(await asked(fix));

          return locked(id);
        },
      });
      answers.push(await asked(fix));

      expect(answers[0]).toMatchObject({ outcome: 'started', mode: 'test' });
      expect(answers[1]).toEqual(answers[0]);
      expect(searches().map((each) => each.isActive)).toEqual([false, true]);
    });

    describe('that ends just before it would give way', () => {
      const endsAs = async (ends: () => Promise<void> | void) => {
        await memory.searchRepository.add(scheduled(true));

        const { locked } = memory.searchRepository;

        Object.assign(memory.searchRepository, {
          locked: async (id: SearchId) => {
            Object.assign(memory.searchRepository, { locked });
            await ends();

            return locked(id);
          },
        });
        unchanged();

        return asked(canaryAsk);
      };
      const withResult = () => {
        memory.searches.set(
          'search_scheduled',
          finished('search_scheduled', 0),
        );
      };
      const stoppedByPerson = async () => {
        const search = present(
          await memory.searchRepository.find(SearchId.of('search_scheduled')),
        );

        await memory.searchRepository.save(search.stop(NOW, BY));
      };

      it('starts the pattern’s search when a person stopped it', async () => {
        expect(await endsAs(stoppedByPerson)).toMatchObject({
          outcome: 'started',
        });
        expect(searches().map((each) => each.isActive)).toEqual([false, true]);
      });

      it('starts none while its result is pending', async () => {
        expect(await endsAs(withResult)).toMatchObject({
          code: 'result-pending',
        });
        expect(searches()).toHaveLength(1);
      });

      it('starts none while the config pull request of its result is open', async () => {
        const opened = async () => {
          await stoppedByPerson();
          await pullRequests.add(
            ConfigPullRequest.pick({
              id: ConfigPullRequestId.of('pull_1'),
              searchId: SearchId.of('search_scheduled'),
              candidateId: CandidateId.of('candidate_one'),
              station: STATION,
              stationKey: 'build',
              candidateName: CandidateName.rehydrate('one'),
              lineKey: 'delivery',
              source: {
                repository: Repository.of('acme/platform'),
                path: 'teams/core/delivery.tf',
              },
              at: NOW,
              by: BY,
            }),
          );
        };

        expect(await endsAs(opened)).toMatchObject({
          code: 'pull-request-open',
        });
        expect(searches()).toHaveLength(1);
      });

      it('starts none once search was turned off meanwhile', async () => {
        const turnedOff = async () => {
          await stoppedByPerson();

          const live = suppliers.configs.live.bind(suppliers.configs);

          suppliers.configs.live = async (...of) => {
            const config = await live(...of);

            return config && { ...config, search: null };
          };
        };

        expect(await endsAs(turnedOff)).toMatchObject({ code: 'search-off' });
        expect(searches()).toHaveLength(1);
      });
    });

    it('counts once for the day when two people join it at the same moment', async () => {
      await memory.candidateRepository.add(candidateOf('live'));
      await memory.searchRepository.add(scheduled(true));

      const { locked } = memory.scheduleRepository;
      const answers: StationChangeTestOutcome[] = [];

      Object.assign(memory.scheduleRepository, {
        locked: async (id: StationId) => {
          Object.assign(memory.scheduleRepository, { locked });
          answers.push(
            await asked({
              mode: 'search',
              name: 'theirs',
              requester: UserId.of('user_other'),
            }),
          );

          return locked(id);
        },
      });
      answers.push(
        await asked({
          mode: 'search',
          name: 'ours',
          fields: { prompt: 'Test twice.' },
        }),
      );

      expect(answers.map((each) => each.outcome)).toEqual(['joined', 'joined']);
      expect(
        memory.schedules.get(STATION.stationId.value)?.requests?.counted,
      ).toHaveLength(1);
    });

    it('stays when the pattern’s search would be refused for its readiness, which is checked before the scheduled search gives way', async () => {
      await memory.searchRepository.add(scheduled(true));
      suppliers.dispatch.invalidAgent = {
        field: 'harness',
        reason: 'is unknown',
      };
      unchanged();

      expect(await asked(canaryAsk)).toMatchObject({
        outcome: 'refused',
        code: 'no-agent',
      });
      expect(searches().map((each) => each.isActive)).toEqual([true]);
    });

    it('stays when the pattern’s search is refused before it would start', async () => {
      await memory.searchRepository.add(scheduled(true));
      drift = {
        kind: 'drifted',
        repository: 'acme/platform',
        path: 'teams/core/delivery.tf',
        fields: ['prompt'],
      };
      unchanged();

      expect(await asked(canaryAsk)).toMatchObject({ code: 'source-drifted' });
      expect(searches().map((each) => each.isActive)).toEqual([true]);
    });

    describe('that a person’s own fix would replace', () => {
      const fixFor = (...tasks: readonly string[]) => ({
        pattern: PatternAim.of({
          code: 'cat-missing-path',
          shows: 'The run calls cat on a path that is not there',
          gate: 'yes',
          tasks: tasks.map((each) => TaskId.of(each)),
          runs: [],
        }),
      });
      const FIX = fixFor('task_0', 'task_1', 'task_2', 'task_3');
      const stays = () => {
        expect(searches().map((each) => each.isActive)).toEqual([true]);
        expect(suppliers.dispatch.cancelledSearchRuns).toEqual([]);
        expect(
          present(memory.schedules.get(STATION.stationId.value)),
        ).toMatchObject({ requests: null, pendingSteps: [] });
        expect(
          [...memory.budgets.values()].flatMap((each) => each.admissions),
        ).toEqual([]);
      };
      const running = (): Promise<void> =>
        memory.searchRepository.add(scheduled(true));
      // Just before the fix would start in its place.
      const meanwhile = (happens: () => Promise<void>) => {
        const { locked } = memory.searchRepository;

        Object.assign(memory.searchRepository, {
          locked: async (id: SearchId) => {
            Object.assign(memory.searchRepository, { locked });
            await happens();

            return locked(id);
          },
        });
      };

      // Another search of the line spent it once the fix was checked.
      const spentMeanwhile = (amount: number, currency?: string) => {
        memory.beforeMonthLock = async () => {
          memory.searches.set(
            'search_spent',
            finished('search_spent', amount, currency),
          );
        };
      };

      beforeEach(() => {
        policy = policyOf({ monthlyCeiling: 1_000 });
      });

      it('stays when the replay set could take in none of the pattern’s tasks once it stopped', async () => {
        await running();

        expect(await asked(fixFor('task_unreplayed'))).toMatchObject({
          code: 'pattern-tasks-unreplayable',
        });
        stays();
      });

      it('stays when the replay set would have no room for the pattern’s tasks once it stopped', async () => {
        await withNoRoomFor('task_unreplayed');
        await running();

        expect(await asked(fixFor('task_unreplayed'))).toMatchObject({
          code: 'pattern-tasks-without-room',
        });
        stays();
      });

      it('stays when a replay a person started holds the set too', async () => {
        await running();
        await memory.replayRepository.add(aReplay());
        suppliers.trialableRuns.recent = [ranOnce('task_new')];

        expect(await asked(fixFor('task_new'))).toMatchObject({
          code: 'replay-set-in-use',
          reason: expect.stringContaining(
            `in use by replay ${aReplay().id.value},`,
          ) as unknown,
        });
        stays();
      });

      it('hands the set over with the pattern’s tasks in it as the fix starts, and not before', async () => {
        await running();
        suppliers.trialableRuns.recent = [ranOnce('task_new')];
        suppliers.insights.acceptedLater.set('run_of_task_new', 'accepted_new');

        const holdsNew = () =>
          [...memory.sets.values()].some((each) =>
            each.entries.some((entry) => entry.taskId.value === 'task_new'),
          );
        let heldBefore: boolean | null = null;

        meanwhile(async () => {
          heldBefore = holdsNew();
        });

        expect(
          await asked(
            fixFor('task_0', 'task_1', 'task_2', 'task_3', 'task_new'),
          ),
        ).toMatchObject({ outcome: 'started' });
        expect(heldBefore).toBe(false);
        expect(holdsNew()).toBe(true);
        expect(searches().map((each) => each.isActive)).toEqual([false, true]);
        expect(searches()[0]?.stopReason).toBe('superseded');
      });

      it('is replaced on what the judge asks now, though a refused ask went by what it asked before', async () => {
        const judged = new FakeJudgedRuns();
        const service = tests(judged);

        policy = policyOf({ monthlyCeiling: 100 });
        await running();
        expect(await asked(FIX, service)).toMatchObject({
          code: 'monthly-ceiling',
        });

        policy = policyOf({ monthlyCeiling: 1_000 });
        handsOver(judged, 'accepted_original_0');
        now = later(1_000);

        expect(await asked(FIX, service)).toMatchObject({ outcome: 'started' });
        expect(searches().map((each) => each.isActive)).toEqual([false, true]);
        expect(questionPinned()).toBe('handover');
      });

      it('stays when the month has no room for both, and says what it holds of it', async () => {
        policy = policyOf({ monthlyCeiling: 100 });
        await running();

        const answer = await asked(FIX);

        expect(answer).toMatchObject({
          code: 'monthly-ceiling',
          reason: expect.stringMatching(
            /^This search needs 10\.00 USD, .+ have 0\.00 USD of 100\.00 USD .+ left until .+\. The scheduled search of the station goes on and holds up to 99\.00 USD of it until it ends: ask for this again then, or raise monthly_ceiling to at least 110\.00 USD\.$/,
          ) as unknown,
        });
        stays();
      });

      it('says that the month has no room, and not that the scheduled search holds some, where its end would make too little', async () => {
        policy = policyOf({ monthlyCeiling: 120 });
        await running();
        spentMeanwhile(115);

        const answer = await asked(FIX);

        expect(answer).toMatchObject({
          code: 'monthly-ceiling',
          reason: expect.stringMatching(
            /^This search needs 10\.00 USD, .+ left until [\d-]+; raise monthly_ceiling to at least 225\.00 USD\.$/,
          ) as unknown,
        });
        memory.searches.delete('search_spent');
        stays();
      });

      it('says nothing of the scheduled search where the month does not count it, as it started in an earlier one', async () => {
        policy = policyOf({ monthlyCeiling: 100 });
        await memory.searchRepository.add(
          aSearch({
            id: 'search_scheduled',
            set: aSet(10),
            at: new Date(NOW.getTime() - 40 * DAY),
          }),
        );
        spentMeanwhile(95);

        expect(await asked(FIX)).toMatchObject({
          code: 'monthly-ceiling',
          reason: expect.stringMatching(
            /5\.00 USD of 100\.00 USD .+ left until [\d-]+; raise monthly_ceiling to at least 105\.00 USD\.$/,
          ) as unknown,
        });
        memory.searches.delete('search_spent');
        stays();
      });

      it('is refused in words, and does not break off, when the line has changed its currency since the scheduled search started', async () => {
        policy = policyOf({ monthlyCeiling: 100, currency: 'EUR' });
        await running();
        spentMeanwhile(95, 'EUR');

        expect(await asked(FIX)).toMatchObject({
          code: 'monthly-ceiling',
          reason: expect.stringMatching(
            /5\.00 EUR of 100\.00 EUR .+ left until [\d-]+; raise monthly_ceiling to at least 105\.00 EUR\.$/,
          ) as unknown,
        });
        memory.searches.delete('search_spent');
        stays();
      });

      it('has started, and writes down what went wrong, when the run of the scheduled search cannot be cancelled at once', async () => {
        await running();
        suppliers.dispatch.cancelSearchRun = async () => {
          throw new Error('Runners does not answer');
        };

        expect(await asked(FIX)).toMatchObject({ outcome: 'started' });
        expect(searches().map((each) => each.isActive)).toEqual([false, true]);
        expect(warned).toEqual([
          expect.objectContaining({ searchId: 'search_scheduled' }),
        ]);
      });

      it('stays when its month fills up just before the fix would start', async () => {
        await running();

        spentMeanwhile(980);

        expect(await asked(FIX)).toMatchObject({
          code: 'monthly-ceiling',
          reason: expect.stringContaining(
            'The scheduled search of the station goes on and holds up to',
          ) as unknown,
        });
        expect(searches().map((each) => each.isActive)).toEqual([true, false]);
        memory.searches.delete('search_spent');
        stays();
      });

      it('stays for a person who asked it for something just before the fix would start', async () => {
        await running();
        await memory.candidateRepository.add(candidateOf('live'));
        meanwhile(async () => {
          expect(await asked({ mode: 'search', name: 'theirs' })).toMatchObject(
            { outcome: 'joined' },
          );
        });

        expect(await asked(FIX)).toMatchObject({ code: 'search-running' });
        expect(searches().map((each) => each.isActive)).toEqual([true]);
        expect(searches()[0]?.requested.map((each) => each.name.value)).toEqual(
          ['theirs'],
        );
      });

      it('leaves the set as it is when a person started a replay of it just before the fix starts', async () => {
        await running();
        suppliers.trialableRuns.recent = [ranOnce('task_new')];
        suppliers.insights.acceptedLater.set('run_of_task_new', 'accepted_new');
        meanwhile(async () => {
          await memory.replayRepository.add(aReplay());
        });

        expect(
          await asked(
            fixFor('task_0', 'task_1', 'task_2', 'task_3', 'task_new'),
          ),
        ).toMatchObject({ outcome: 'started' });
        expect(searches().map((each) => each.isActive)).toEqual([false, true]);
        expect(
          [...memory.sets.values()].some((each) =>
            each.entries.some((entry) => entry.taskId.value === 'task_new'),
          ),
        ).toBe(false);
      });

      it('stops its replays, which do not keep the set from the fix, as the fix starts', async () => {
        await memory.searchRepository.add(
          aSearch({ id: 'search_scheduled', set: aSet(10) }),
        );
        await memory.replayRepository.add(
          aReplay({
            id: 'replay_seed',
            searchId: SearchId.of('search_scheduled'),
          }),
        );
        suppliers.trialableRuns.recent = [ranOnce('task_new')];
        suppliers.insights.acceptedLater.set('run_of_task_new', 'accepted_new');

        expect(
          await asked(
            fixFor('task_0', 'task_1', 'task_2', 'task_3', 'task_new'),
          ),
        ).toMatchObject({ outcome: 'started' });
        expect(memory.replays.get('replay_seed')?.isInProgress).toBe(false);
        expect(
          [...memory.sets.values()].some((each) =>
            each.entries.some((entry) => entry.taskId.value === 'task_new'),
          ),
        ).toBe(true);
      });

      it('looks again when the set changed just before the fix would start', async () => {
        await running();
        meanwhile(async () => {
          const [set] = memory.sets.values();

          await memory.setRepository.save(set.askedAs(new Map()));
        });

        expect(await asked(FIX)).toMatchObject({ outcome: 'started' });
        expect(searches().map((each) => each.isActive)).toEqual([false, true]);
      });

      it('gives up when the station changes each time the fix would start', async () => {
        await running();

        const { locked } = memory.searchRepository;
        let changes = 0;

        Object.assign(memory.searchRepository, {
          locked: async (id: SearchId) => {
            const [set] = memory.sets.values();

            changes += 1;
            await memory.setRepository.save(set.askedAs(new Map()));

            return locked(id);
          },
        });

        expect(await asked(FIX)).toMatchObject({
          code: 'search-running',
          reason: expect.stringContaining(
            'Please ask for it again.',
          ) as unknown,
        });
        expect(changes).toBe(3);
        stays();
      });
    });
  });

  it('ignores the cooldown of the station', async () => {
    const schedule = memory.schedules.get(STATION.stationId.value);

    await memory.scheduleRepository.save(
      present(schedule).started({
        searched: [],
        inSet: [],
        at: now,
        cooldownMilliseconds: 3 * DAY,
        requestsPerDay: 3,
        searchId: SearchId.of('search_earlier'),
        request: null,
        candidates: [],
      }),
    );

    expect(await asked()).toMatchObject({ outcome: 'started' });
  });
});
