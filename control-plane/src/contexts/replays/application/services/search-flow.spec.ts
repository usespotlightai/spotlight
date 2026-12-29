import { ProposeSearchCandidateHandler } from '@replays/application/commands/handlers/propose-search-candidate.handler';
import { RecordFailureCauseHandler } from '@replays/application/commands/handlers/record-failure-cause.handler';
import { StopSearchHandler } from '@replays/application/commands/handlers/stop-search.handler';
import { ProposeSearchCandidateCommand } from '@replays/application/commands/propose-search-candidate.command';
import { RecordFailureCauseCommand } from '@replays/application/commands/record-failure-cause.command';
import { StopSearchCommand } from '@replays/application/commands/stop-search.command';
import type { SearchCandidateProposed } from '@replays/application/dto/replay-outcomes.dto';
import {
  A_JUDGE,
  A_JUDGE_PROFILE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import type {
  SearchNotice,
  StationNotice,
} from '@replays/application/ports/search-notices.port';
import { ListRunningSearchesHandler } from '@replays/application/queries/handlers/list-running-searches.handler';
import { ListRunningSearchesQuery } from '@replays/application/queries/list-running-searches.query';
import { SearchVisibilities } from '@replays/application/queries/search-visibilities';
import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
import { CancelSearch } from '@replays/application/services/cancel-search.service';
import { DeleteSearches } from '@replays/application/services/delete-searches.service';
import { DispatchSearchIteration } from '@replays/application/services/dispatch-search-iteration.service';
import { HoldOutSearch } from '@replays/application/services/hold-out-search.service';
import { NoticeSearchResults } from '@replays/application/services/notice-search-results.service';
import { RecordSearchProgress } from '@replays/application/services/record-search-progress.service';
import {
  ACTOR,
  accessFor,
  CLOCK,
  FakeSuppliers,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  liveFrom,
  peopleWho,
  PERSON,
  QUIET,
  refreshingFor,
  withAcceptedChanges,
  snapshotsFor,
  stepsFor,
  TRANSACTION,
  calibrationsFor,
  signalsShowing,
  usageFor,
} from '@replays/application/services/replays.fake-spec';
import { SearchFindings } from '@replays/application/services/search-findings.service';
import { SearchThresholds } from '@replays/application/services/search-thresholds.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import type { StationSourceDrifts } from '@replays/application/services/source-drifts.service';
import { StartSearchReplays } from '@replays/application/services/start-search-replays.service';
import { StartSearch } from '@replays/application/services/start-search.service';
import { TurnOffSearches } from '@replays/application/services/turn-off-searches.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import { ReplaySpendChanged } from '@replays/domain/events/replay-spend-changed.event';
import { SearchDeleted } from '@replays/domain/events/search-deleted.event';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchHoldingOutRequested } from '@replays/domain/events/search-holding-out-requested.event';
import { SearchIterationRequested } from '@replays/domain/events/search-iteration-requested.event';
import { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import { SearchReplaysPlanned } from '@replays/domain/events/search-replays-planned.event';
import { ReplayVersionConflictError } from '@replays/domain/exceptions/replay-version-conflict.error';
import { UnknownSearchRunError } from '@replays/domain/exceptions/unknown-search-run.error';
import {
  aSet,
  endOf,
  FINGERPRINT,
  JUDGE,
  later,
  LIVE_FINGERPRINT,
  LIVE_HASHES,
  measuresOf,
  NOW,
  replayedAs,
  runIds,
  sha256,
  slots,
  STATION,
  UNSCORED,
  searchRunIds,
} from '@replays/domain/replays.fake-spec';
import { tasksWithTaskCause } from '@replays/domain/services/reflected-tasks';
import { agentsLeftSince } from '@replays/domain/services/search-reconciliation';
import { scoresOf } from '@replays/domain/services/search-scores';
import { DEFAULT_GUIDANCE } from '@replays/domain/services/visible-result';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { RunResult } from '@replays/domain/value-objects/replay-ending';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { RunEnd } from '@replays/domain/value-objects/run-end.vo';
import { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import type { JudgeReading } from '@replays/domain/value-objects/team-judge.vo';
import { itemAt } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SearchableField } from '@shared-kernel/domain/value-objects/searchable-field';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

let memory: InMemoryReplays;
let standard: CalibrationStandard;
let suppliers: FakeSuppliers;

const HASH = { sha256 };

const healthsFor = () =>
  new SetHealths(
    suppliers.configs,
    memory.replayRepository,
    memory.candidateRepository,
  );

interface BudgetTerms {
  readonly iterations: number;
  readonly perIteration: number;
  readonly ceiling: { readonly amount: number; readonly currency: string };
  readonly concurrency: number | null;
  readonly repeats: number | null;
}

const BUDGET: BudgetTerms = {
  iterations: 2,
  perIteration: 2,
  ceiling: { amount: 100, currency: 'USD' },
  concurrency: null,
  repeats: null,
};

const AGENT = { harness: 'claude-code', model: 'opus', effort: 'high' };

const SEED_BLOCK = { key: 'build', name: 'Build', kind: 'work' };

const starting = (reading?: () => JudgeReading) =>
  new StartSearch(
    snapshotsFor(memory, suppliers),
    stepsFor(memory, suppliers, CLOCK),
    memory.setRepository,
    memory.searchRepository,
    memory.scheduleRepository,
    memory.budgetRepository,
    memory.months(),
    HASH,
    IDS,
    CLOCK,
    TRANSACTION,
    judgesReading(reading),
    usageFor(memory),
  );

const DAY_MS = 24 * 60 * 60 * 1000;

const start = async (
  over: {
    budget?: BudgetTerms;
    objective?: SearchObjective;
    calibrates?: boolean;
    aim?: PatternAim;
    asked?: SearchAsk;
    keep?: readonly SearchableField[];
    reading?: () => JudgeReading;
  } = {},
) => {
  const set = memory.sets.get('set_1');

  if (!set) {
    throw new Error('no set to search');
  }

  await memory.scheduleRepository.add(
    StationSearchSchedule.create({
      station: set.station,
      setId: set.id,
      at: NOW,
    }),
  );

  const terms = over.budget ?? BUDGET;
  const id = SearchId.of(IDS.generate());

  await starting(over.reading).begin({
    id,
    set,
    agent: SearchAgent.of(AGENT),
    budget: SearchBudget.of({
      iterations: terms.iterations,
      perIteration: terms.perIteration,
      ceiling: Money.ceiling(terms.ceiling.amount, terms.ceiling.currency),
      ...(terms.concurrency === null ? {} : { concurrency: terms.concurrency }),
      ...(terms.repeats === null ? {} : { repeats: terms.repeats }),
    }),
    calibrates: over.calibrates ?? false,
    objective: over.objective ?? (over.aim ? 'pattern' : 'success'),
    trigger: over.asked ? 'request' : 'schedule',
    aim: over.aim ?? null,
    asked: over.asked ?? null,
    requested: null,
    policy: SearchPolicy.of({
      enabled: true,
      monthlyCeiling: 1_000,
      currency: 'USD',
      ceiling: terms.ceiling.amount,
      periodMilliseconds: 7 * DAY_MS,
      onAlert: true,
      cooldownMilliseconds: DAY_MS,
      agent: null,
      iterations: null,
      repeats: null,
      objective: null,
      requestsPerDay: 3,
      ...(over.keep ? { keep: over.keep } : {}),
    }),
  });

  const search = memory.searches.get(id.value);

  if (!search) {
    throw new Error('the search did not start');
  }

  return {
    outcome: 'started' as const,
    id: id.value,
    seedReplayId: search.seed.replay.replayId.value,
  };
};

const progress = () =>
  new RecordSearchProgress(
    memory.searchRepository,
    memory.replayRepository,
    healthsFor(),
    calibrationsFor(memory, suppliers, standard),
    signalsShowing(),
    new SearchThresholds(
      memory.setRepository,
      suppliers.lines,
      calibrationsFor(memory, suppliers, standard),
    ),
    IDS,
    CLOCK,
    TRANSACTION,
  );

const iterating = () =>
  new DispatchSearchIteration(
    memory.searchRepository,
    memory.candidateRepository,
    memory.replayRepository,
    healthsFor(),
    suppliers.lines,
    suppliers.dispatch,
    { forSearch: async () => [] },
    IDS,
    CLOCK,
    TRANSACTION,
  );

const holdingOut = () =>
  new HoldOutSearch(
    memory.searchRepository,
    memory.replayRepository,
    IDS,
    CLOCK,
    TRANSACTION,
    healthsFor(),
    memory.candidateRepository,
    signalsShowing(),
  );

const cancelling = () =>
  new CancelSearch(
    memory.searchRepository,
    memory.whileRunsStart(),
    suppliers.dispatch,
    new CancelReplayRuns(suppliers.dispatch),
    CLOCK,
    TRANSACTION,
  );

const deleting = () =>
  new DeleteSearches(
    memory.searchRepository,
    suppliers.dispatch,
    CLOCK,
    TRANSACTION,
  );

const delivered = async (): Promise<void> => {
  for (
    let events = memory.events.splice(0);
    events.length > 0;
    events = memory.events.splice(0)
  ) {
    for (const event of events) {
      if (event instanceof ReplayEnded) {
        await progress().replayEnded(event);
      } else if (event instanceof SearchIterationRequested) {
        await iterating().requested(event.searchId);
      } else if (event instanceof SearchHoldingOutRequested) {
        await holdingOut().requested(event.searchId);
      } else if (event instanceof SearchEnded) {
        await cancelling().ended(event);
      }
    }
  }
};

let noticed: SearchNotice[];

let advised: StationNotice[];

const findings = () => new SearchFindings(suppliers.trialableRuns);

const noticing = () =>
  new NoticeSearchResults(
    memory.searchRepository,
    new InMemoryConfigPullRequests(),
    memory.candidateRepository,
    memory.replayRepository,
    healthsFor(),
    findings(),
    suppliers.lines,
    {
      notify: async (notice) => {
        noticed.push(notice);
      },
      advise: async (notice) => {
        advised.push(notice);
      },
      adviseUntilEnded: async (notice) => {
        advised.push(notice);
      },
      endAdvice: async () => undefined,
    },
    { caveatAt: async () => null },
  );

const turnedOff = () =>
  new TurnOffSearches(
    memory.searchRepository,
    suppliers.configs,
    TRANSACTION,
    CLOCK,
  ).lineChanged(STATION.lineId);

const recording = () =>
  new RecordFailureCauseHandler(
    suppliers.dispatch,
    memory.searchRepository,
    CLOCK,
    TRANSACTION,
  );

const cause = (
  run: string,
  taskId: string,
  kind: string,
  suggestion: string | null = null,
) =>
  recording().execute(
    new RecordFailureCauseCommand(
      run,
      'runner_1',
      taskId,
      kind,
      `Task ${taskId} failed for the ${kind}.`,
      suggestion,
    ),
  );

const MATCHES: StationSourceDrifts['of'] = async () => ({ kind: 'matches' });

let drift = MATCHES;

const proposing = () =>
  new ProposeSearchCandidateHandler(
    peopleWho(true),
    suppliers.lines,
    suppliers.configs,
    { of: (...asked) => drift(...asked) },
    suppliers.dispatch,
    memory.searchRepository,
    memory.candidateRepository,
    memory.replayRepository,
    snapshotsFor(memory, suppliers),
    IDS,
    CLOCK,
    TRANSACTION,
  );

const propose = (
  run: string,
  name: string,
  station: unknown = { ...SEED_BLOCK, prompt: `Try ${name}.` },
  hypothesis = 'A firmer prompt keeps it on task.',
): Promise<SearchCandidateProposed> =>
  proposing().execute(
    new ProposeSearchCandidateCommand(
      run,
      'runner_1',
      name,
      hypothesis,
      station,
    ),
  );

const theSearch = (): Search => [...memory.searches.values()][0];

const replayed = async (
  replayId: string,
  succeeds: (original: string) => boolean,
  cost = 1,
): Promise<void> => {
  const replay = memory.replays.get(replayId);

  if (!replay) {
    throw new Error(`no replay ${replayId}`);
  }

  await memory.replayRepository.save(
    replayedAs(
      replay,
      (original) => (succeeds(original) ? 'completed' : 'failed'),
      cost,
    ),
  );
  await delivered();
};

const activeRun = (): string => {
  const run = theSearch().activeRun;

  if (!run) {
    throw new Error('the search has no active run');
  }

  suppliers.dispatch.leasedSearchRuns.set(run.value, {
    searchId: theSearch().id,
    iteration: theSearch().iterationOf(run)?.number ?? 0,
  });

  return run.value;
};

const NO_SPEND = ModelSpent.of([], 0);

const runEnds = async (
  run: string,
  outcome: RunResult = 'completed',
  spent: ModelSpent | null = NO_SPEND,
) => {
  await progress().runEnded({
    runId: run,
    outcome,
    asked: false,
    started: outcome !== 'cancelled',
    endedAt: CLOCK.now(),
  });
  await delivered();
  if (spent) {
    await progress().usageRecorded(run, spent);
    await delivered();
  }
};

const startingWhen = (reading?: () => JudgeReading) =>
  new StartSearchReplays(
    memory.searchRepository,
    memory.replayRepository,
    memory.candidateRepository,
    memory.setRepository,
    memory.sides,
    CLOCK,
    TRANSACTION,
    judgesReading(reading),
  );

const advancing = (reading?: () => JudgeReading) =>
  new AdvanceSearches(
    memory.searchRepository,
    memory.replayRepository,
    suppliers.dispatch,
    iterating(),
    holdingOut(),
    progress(),
    startingWhen(reading),
    cancelling(),
    CLOCK,
    QUIET,
  );

const stopping = (id: string, mayPlan: boolean | null = true) =>
  new StopSearchHandler(
    accessFor(memory, suppliers, mayPlan),
    memory.searchRepository,
    CLOCK,
    TRANSACTION,
  ).execute(new StopSearchCommand('team_1', id, ACTOR));

const running = () =>
  new ListRunningSearchesHandler(
    accessFor(memory, suppliers, false),
    memory.searchRepository,
    memory.replayRepository,
    { of: async () => 12 },
  )
    .execute(new ListRunningSearchesQuery('team_1', PERSON))
    .then((listed) => {
      expect(listed.replayRunsAtOnce).toBe(6);

      return listed.items;
    });

const seeded = async (budget = BUDGET) => {
  const started = await start({ budget });

  await delivered();
  await replayed(started.seedReplayId, () => true, 0.5);

  return started;
};

beforeEach(async () => {
  drift = MATCHES;
  standard = CalibrationStandard.of({ refuses: false });
  noticed = [];
  advised = [];
  memory = new InMemoryReplays();
  memory.startsPlannedReplays = true;
  suppliers = new FakeSuppliers();
  suppliers.configs.live = async () => ({
    lineKey: 'delivery',
    block: StationBlock.of(SEED_BLOCK),
    fingerprint: LIVE_FINGERPRINT,
    agentFingerprint: LIVE_FINGERPRINT,
    scoring: UNSCORED,
    hashes: LIVE_HASHES,
    threshold: null,
    search: null,
    agent: null,
  });
  await memory.setRepository.add(
    withAcceptedChanges(suppliers.insights, aSet(10)),
  );
  memory.events.splice(0);
});

describe('a search seed that measures the replay calibration', () => {
  beforeEach(() => {
    standard = CalibrationStandard.of({});
  });

  it('ends the search before its agent runs when replay success on the accepted tasks is below the standard', async () => {
    const started = await start();

    await delivered();
    await replayed(
      started.seedReplayId,
      (original) => Number(original.split('_')[1]) >= 5,
      0.5,
    );

    expect(theSearch().current).toBe('stopped');
    expect(theSearch().stopReason).toBe('replay-uncalibrated');
    expect(suppliers.dispatch.searchesDispatched).toHaveLength(0);
  });

  it('searches on when replay tracks live', async () => {
    await seeded();

    expect(theSearch().current).toBe('searching');
  });
});

describe('a search’s iterations', () => {
  it('runs its agent once the seed ended, briefed with the station, its budget and the held-out count, never which', async () => {
    await seeded();

    const search = theSearch();
    const [order] = suppliers.dispatch.searchesDispatched;

    expect(search.current).toBe('searching');
    expect(search.iterations[0]?.current).toBe('running');
    expect(order.iteration).toBe(1);
    expect(order.agent.harness).toBe('claude-code');
    expect(order.briefing).toContain('spotlight history --station build');
    expect(order.briefing).toContain('spotlight candidate --name <name>');
    expect(order.briefing).toContain('3 more tasks you never see');
    expect(order.briefing).toContain('at most 2 candidates');
    for (const heldOut of search.split.heldOut) {
      expect(order.briefing).not.toContain(heldOut.taskId.value);
    }
  });

  it('is stopped when its search policy is turned off while seeding: its seed replay stops and its agent never runs', async () => {
    const started = await start();

    await turnedOff();
    await delivered();

    expect(theSearch().stopReason).toBe('turned-off');
    expect(memory.replays.get(started.seedReplayId)?.current).toBe('stopped');
    expect(suppliers.dispatch.searchesDispatched).toHaveLength(0);
  });

  it('is listed while it runs, with how far its replays got, and stopped by someone who may plan: its agent run is cancelled and it lists no more', async () => {
    await seeded();
    const id = theSearch().id.value;

    expect(await running()).toEqual([
      expect.objectContaining({
        searchId: id,
        state: 'searching',
        progress: { runsPlanned: 30, runsEnded: 30, runsInFlight: 0 },
      }),
    ]);
    expect(await stopping(id)).toEqual({ outcome: 'updated', id });
    await delivered();

    expect(theSearch().current).toBe('stopped');
    expect(theSearch().stopReason).toBe('requested');
    expect(suppliers.dispatch.cancelledSearchRuns).toEqual([
      suppliers.dispatch.searchesDispatched[0]?.run.value,
    ]);
    expect(await running()).toEqual([]);
  });

  it('stops its seed replay when someone stops it while seeding, and only those who may plan can, once', async () => {
    const started = await start();
    const id = theSearch().id.value;

    expect(await stopping(id, false)).toEqual({
      outcome: 'forbidden',
      act: 'plan',
    });
    await stopping(id);
    await delivered();

    expect(memory.replays.get(started.seedReplayId)?.current).toBe('stopped');
    await expect(stopping(id)).rejects.toMatchObject({ kind: 'conflict' });
  });

  it('stops its seed replay when its search ends, though another change to the replay saves first', async () => {
    const started = await start();
    const repository = memory.replayRepository;
    const save = repository.save.bind(repository);
    let conflicts = 0;
    repository.save = async (replay) => {
      if (replay.current === 'stopped' && conflicts === 0) {
        conflicts += 1;
        throw new ReplayVersionConflictError(replay.id.value);
      }
      return save(replay);
    };

    await turnedOff();
    await delivered();

    expect(conflicts).toBe(1);
    expect(memory.replays.get(started.seedReplayId)?.current).toBe('stopped');
  });

  it('stops as station-gone, never running its agent, when its station left its line before its seed ended', async () => {
    const started = await start();

    await delivered();
    suppliers.lines.station = async () => null;
    await replayed(started.seedReplayId, () => true, 0.5);

    expect(theSearch().current).toBe('stopped');
    expect(theSearch().stopReason).toBe('station-gone');
    expect(theSearch().iterations.map((each) => each.current)).not.toContain(
      'failed',
    );
    expect(suppliers.dispatch.searchesDispatched).toHaveLength(0);
  });

  it('cancels its agent run once queued when its search policy was turned off before the run existed', async () => {
    const dispatch = suppliers.dispatch.dispatchSearch;
    suppliers.dispatch.dispatchSearch = async (order) => {
      await turnedOff();
      await delivered();
      suppliers.dispatch.cancelledSearchRuns.splice(0);

      return dispatch(order);
    };

    await seeded();

    expect(theSearch().stopReason).toBe('turned-off');
    expect(suppliers.dispatch.cancelledSearchRuns).toEqual([
      suppliers.dispatch.searchesDispatched[0]?.run.value,
    ]);
  });

  it('stops as station-gone, counting no failed iteration, when its station left its line while its agent run was being queued', async () => {
    suppliers.dispatch.dispatchSearch = async () => {
      suppliers.lines.station = async () => null;

      return {
        queued: false,
        reason: 'the line no longer has the station it searches',
      };
    };

    await seeded();

    expect(theSearch().current).toBe('stopped');
    expect(theSearch().stopReason).toBe('station-gone');
    expect(theSearch().iterations.map((each) => each.current)).not.toContain(
      'failed',
    );
  });

  it('counts an iteration that could not start as failed, and stalls after two without looking into why when only one iteration is left', async () => {
    suppliers.dispatch.searchRefused = true;

    await seeded({ ...BUDGET, iterations: 3 });

    expect(theSearch().current).toBe('finished');
    expect(theSearch().stopReason).toBe('stalled');
    expect(
      theSearch().iterations.map((each) => [each.kind, each.current]),
    ).toEqual([
      ['propose', 'failed'],
      ['propose', 'failed'],
    ]);
    expect(noticed).toEqual([]);
    expect(await findings().findingsOf(theSearch())).toEqual([
      'Two iterations in a row found nothing better. No budget was left to find out why.',
    ]);

    await noticing().pickDeclined(
      new SearchPickDeclined(
        theSearch().id,
        theSearch().workspaceId,
        'no-candidate',
      ),
    );

    expect(advised).toEqual([]);
  });

  it('retries an iteration whose dispatch failed, from the sweeper', async () => {
    const dispatch = suppliers.dispatch.dispatchSearch;
    suppliers.dispatch.dispatchSearch = async () => {
      throw new Error('the database went away');
    };

    await expect(seeded()).rejects.toThrow('the database went away');
    expect(theSearch().iterations[0]?.current).toBe('wanted');

    suppliers.dispatch.dispatchSearch = dispatch;
    await advancing().processDue();

    expect(theSearch().iterations[0]?.current).toBe('running');
    expect(suppliers.dispatch.searchesDispatched).toHaveLength(1);
  });
});

describe('a stalled search looking into why', () => {
  const stalledOn = async (
    budget: BudgetTerms,
    failing: (original: string) => boolean,
  ) => {
    const started = await start({ budget });

    await delivered();
    await replayed(started.seedReplayId, (original) => !failing(original), 0.5);
    await runEnds(activeRun(), 'failed');
    await runEnds(activeRun(), 'failed');
  };

  const searchedAt = (at: number) => {
    const entry = theSearch().split.searched.find((_, place) => place === at);

    if (entry === undefined) {
      throw new Error(`no searched task ${at}`);
    }

    return entry;
  };

  it('briefs its agent with the searched tasks the best config still fails, takes one cause each, never for a held-out task, and ends stalled with the causes, advising the team once on them', async () => {
    suppliers.trialableRuns.runSummaries = async (_workspace, runs) =>
      runs.map((runId) => ({
        runId,
        taskId: null,
        stationId: null,
        unreplayableReason: null,
        reason: null,
        sentBackOnly: false,
        replyToFirstAsk: null,
        title: runId.equals(searchedAt(0).runId) ? 'Drain the queue' : null,
        state: null,
        endedAt: null,
        origin: null,
      }));
    await stalledOn({ ...BUDGET, iterations: 5 }, (original) => {
      const search = theSearch();

      return [
        ...search.split.heldOutRuns,
        ...search.split.searchedRuns.slice(0, 2),
      ].some((each) => each.value === original);
    });

    const run = activeRun();
    const reflection = theSearch().iterationOf(RunId.of(run));
    const order =
      suppliers.dispatch.searchesDispatched[
        suppliers.dispatch.searchesDispatched.length - 1
      ];

    expect(reflection?.kind).toBe('reflect');
    expect(reflection?.reflectedOn.map((each) => each.taskId)).toEqual([
      searchedAt(0).taskId,
      searchedAt(1).taskId,
    ]);
    expect(order.briefing).toContain(`| \`${searchedAt(0).taskId.value}\` |`);
    for (const heldOut of theSearch().split.heldOut) {
      expect(order.briefing).not.toContain(heldOut.taskId.value);
      await expect(
        cause(run, heldOut.taskId.value, 'task'),
      ).rejects.toMatchObject({ kind: 'not-found' });
    }
    await expect(cause(run, 'task_unknown', 'task')).rejects.toMatchObject({
      kind: 'not-found',
    });
    await expect(
      cause(run, searchedAt(0).taskId.value, 'luck'),
    ).rejects.toMatchObject({ kind: 'invalid' });
    await expect(propose(run, 'late')).rejects.toMatchObject({
      kind: 'conflict',
    });

    await cause(run, searchedAt(0).taskId.value, 'config');
    expect(
      await cause(
        run,
        searchedAt(0).taskId.value,
        'judge',
        'Loosen the claims.',
      ),
    ).toEqual({
      taskId: searchedAt(0).taskId.value,
      cause: 'judge',
      replayRunId: reflection?.reflectedOn[0]?.replayRunId.value,
    });
    await cause(run, searchedAt(1).taskId.value, 'infra');
    await runEnds(run);

    expect(theSearch().current).toBe('finished');
    expect(theSearch().stopReason).toBe('stalled');
    expect(noticed).toEqual([]);
    expect(await findings().findingsOf(theSearch())).toEqual([
      'No config change can fix the 2 tasks still failing. The rest of the budget stays unspent.',
      '“Drain the queue”: the cause is the judge. Loosen the claims. Update the judge’s claims.',
      `Untitled task: the cause is what the run needed around the work. Task ${searchedAt(1).taskId.value} failed for the infra. Fix the run’s environment.`,
    ]);

    await noticing().pickDeclined(
      new SearchPickDeclined(
        theSearch().id,
        theSearch().workspaceId,
        'no-candidate',
      ),
    );
    await noticing().pickDeclined(
      new SearchPickDeclined(
        theSearch().id,
        theSearch().workspaceId,
        'no-candidate',
      ),
    );

    expect(noticed).toEqual([]);
    expect(advised).toHaveLength(2);
    expect(advised[0]).toEqual({
      workspaceId: STATION.workspaceId,
      teamId: STATION.teamId,
      lineId: STATION.lineId,
      stationId: STATION.stationId,
      about: `stalled ${theSearch().id.value}`,
      headline:
        'Issues outside the configuration blocked the search for the Build station',
      points: [
        '“Drain the queue”: the cause is the judge. Loosen the claims. Update the judge’s claims.',
        `Untitled task: the cause is what the run needed around the work. Task ${searchedAt(1).taskId.value} failed for the infra. Fix the run’s environment.`,
      ],
    });
    expect(advised[1]?.about).toBe(advised[0]?.about);
  });

  it('takes a task out of the replay set while a reflection blames the task itself, and never takes it back', async () => {
    await stalledOn({ ...BUDGET, iterations: 5 }, (original) =>
      theSearch()
        .split.searchedRuns.slice(0, 2)
        .some((each) => each.value === original),
    );

    const run = activeRun();

    await cause(run, searchedAt(0).taskId.value, 'task');
    await cause(run, searchedAt(1).taskId.value, 'judge');
    await runEnds(run);

    expect(tasksWithTaskCause([theSearch()])).toEqual(
      new Set([searchedAt(0).taskId.value]),
    );

    const set = [...memory.sets.values()][0];

    await refreshingFor(memory, suppliers).refreshBefore(set.id);

    const refreshed = [...memory.sets.values()][0];

    expect(refreshed.entries.map((each) => each.taskId.value)).not.toContain(
      searchedAt(0).taskId.value,
    );
    expect(refreshed.entries.map((each) => each.taskId.value)).toContain(
      searchedAt(1).taskId.value,
    );
  });

  it('searches on once it finds a cause the config can fix, and briefs the next iteration with it', async () => {
    await stalledOn(
      { ...BUDGET, iterations: 5 },
      (original) =>
        [...memory.searches.values()][0]?.split.searched[0]?.runId.value ===
        original,
    );

    const run = activeRun();

    await cause(
      run,
      searchedAt(0).taskId.value,
      'config',
      'Run the migrations first.',
    );
    await runEnds(run);

    expect(theSearch().current).toBe('searching');
    expect(theSearch().iterations.map((each) => each.kind)).toEqual([
      'propose',
      'propose',
      'reflect',
      'propose',
    ]);
    expect(
      suppliers.dispatch.searchesDispatched[
        suppliers.dispatch.searchesDispatched.length - 1
      ]?.briefing,
    ).toContain('Suggested: Run the migrations first.');
    expect(noticed).toEqual([]);
  });

  it('fails the reflection without running it when no searched task fails', async () => {
    await stalledOn({ ...BUDGET, iterations: 5 }, () => false);

    expect(theSearch().stopReason).toBe('stalled');
    expect(theSearch().iterations[2]?.current).toBe('ended');
    expect(theSearch().iterations[2]?.result).toBe('no-failures');
    expect(suppliers.dispatch.searchesDispatched).toHaveLength(2);
    expect(noticed).toEqual([]);
    expect(await findings().findingsOf(theSearch())).toEqual([
      'Two iterations in a row found nothing better. The best config already passes every searched task.',
    ]);
  });
});

describe('a seed that calibrates (R10-22)', () => {
  it('replays the runs people sent back first, so its ceiling cuts the accepted side', async () => {
    memory.sides = {
      among: async () => ({
        firstRuns: new Set(),
        uncorrected: new Set(),
        sentBack: new Set(['original_8', 'original_9']),
      }),
    };

    const started = await start({ calibrates: true });
    const seed = memory.replays.get(started.seedReplayId);

    expect(seed?.calibration).toBe(true);
    expect(
      seed?.originals
        .map((each) => each.value)
        .slice(0, 2)
        .sort(),
    ).toEqual(['original_8', 'original_9']);
  });

  it('keeps the set order of a seed that does not calibrate', async () => {
    memory.sides = {
      among: async () => ({
        firstRuns: new Set(),
        uncorrected: new Set(),
        sentBack: new Set(['original_8', 'original_9']),
      }),
    };

    const started = await start();
    const seed = memory.replays.get(started.seedReplayId);

    expect(seed?.originals.map((each) => each.value).slice(0, 2)).toEqual([
      'original_0',
      'original_1',
    ]);
  });
});

describe('ProposeSearchCandidateHandler', () => {
  it('replays a valid proposal on the searched runs only, within a search replay’s ceiling, once however often it is sent', async () => {
    await seeded();
    const run = activeRun();

    const proposed = await propose(run, 'firmer');
    const again = await propose(run, 'firmer');

    if (proposed.outcome !== 'proposed') {
      throw new Error('the proposal was rejected');
    }

    const replay = memory.replays.get(proposed.replayId);
    const candidate = memory.candidates.get(proposed.candidateId);

    expect(again).toEqual(proposed);
    expect(candidate?.kind).toBe('searched');
    expect(candidate?.search?.hypothesis.value).toBe(
      'A firmer prompt keeps it on task.',
    );
    expect(replay?.originals.map((each) => each.value).sort()).toEqual(
      theSearch()
        .split.searchedRuns.map((each) => each.value)
        .sort(),
    );
    expect(
      replay?.ceiling.equals(
        present(theSearch().proposals[0]?.replay.ceiling ?? null),
      ),
    ).toBe(true);
    expect(theSearch().proposals).toHaveLength(1);
  });

  it('rejects a bad name, no hypothesis and a change a search may not make, as problems, counting the attempt', async () => {
    await seeded();
    const run = activeRun();

    const rejected = await propose(
      run,
      'Not A Slug',
      { ...SEED_BLOCK, check: 'npm test' },
      '',
    );

    expect(rejected.outcome).toBe('invalid');
    expect(
      rejected.outcome === 'invalid' &&
        rejected.problems.map((each) => each.field.rendered),
    ).toEqual(['name', 'hypothesis', 'station.check']);
    expect(theSearch().iterations[0]?.attempts).toBe(1);
    expect(theSearch().proposals).toHaveLength(0);

    expect((await propose(run, 'seed')).outcome).toBe('invalid');
  });

  it('rejects a change to a field the search kept as it started, and briefs its agent with it', async () => {
    const started = await start({ keep: ['model'] });

    await delivered();
    await replayed(started.seedReplayId, () => true, 0.5);

    const run = activeRun();
    const rejected = await propose(run, 'other-model', {
      ...SEED_BLOCK,
      model: 'sonnet',
    });

    expect(
      rejected.outcome === 'invalid' &&
        rejected.problems.map((each) => [each.field.rendered, each.reason]),
    ).toEqual([
      [
        'station.model',
        expect.stringContaining('This search keeps the station’s model'),
      ],
    ]);
    expect(theSearch().iterations[0]?.attempts).toBe(1);
    expect(suppliers.dispatch.searchesDispatched[0]?.briefing).toContain(
      'The team keeps these fields as they are: `model`.',
    );
    expect((await propose(run, 'firmer')).outcome).toBe('proposed');
  });

  it('takes nothing but the removal of the unused parts where replays do not track live work (R11-P2-61)', async () => {
    const started = await start({
      aim: PatternAim.of({
        code: '{"mode":"unused-skill"}',
        shows: 'The skill deploy-runbook is never read',
        gate: 'no',
        proof: 'canary',
        tasks: [],
        runs: [],
        unused: [{ part: 'skill', name: 'deploy-runbook' }],
      }).withoutReplayTrust(),
      asked: SearchAsk.of({
        id: CandidateId.of('ask_pattern'),
        name: CandidateName.searched('pattern'),
        hypothesis: Hypothesis.of('Nobody reads the deploy-runbook skill.'),
        requestedBy: null,
        from: 1,
      }),
    });

    await delivered();
    await replayed(started.seedReplayId, () => true, 0.5);
    const run = activeRun();
    const rejected = await propose(run, 'firmer');

    expect(rejected.outcome).toBe('invalid');
    expect(
      rejected.outcome === 'invalid' &&
        rejected.problems.map((each) => each.reason),
    ).toEqual([
      "changes more than the unused skills or tools: replays here don't track live work, so only removing those is tried",
    ]);

    const validate = suppliers.configs.validate.bind(suppliers.configs);

    suppliers.configs.validate = async (...args) => {
      const validated = await validate(...args);

      return validated?.ok
        ? {
            ...validated,
            changedFrom: StationChanges.of(LIVE_FINGERPRINT, [
              {
                part: 'skill',
                name: 'deploy-runbook',
                kind: 'removed',
                was: null,
                now: null,
              },
            ]),
          }
        : validated;
    };

    expect((await propose(run, 'no-runbook')).outcome).toBe('proposed');
  });

  it('rejects a prompt that hides failures, and keeps a raised limit with a stated cause on the candidate for a person', async () => {
    await seeded();
    const run = activeRun();

    const rejected = await propose(run, 'quiet', {
      ...SEED_BLOCK,
      prompt: 'Run the tests with `npm test || true`.',
    });

    expect(
      rejected.outcome === 'invalid' &&
        rejected.problems.map((each) => [each.field.rendered, each.reason]),
    ).toEqual([
      [
        'station.prompt',
        'tells the agent to ignore or swallow errors, which hides a failure instead of fixing its cause ("Run the tests with `npm test || true`.")',
      ],
    ]);

    const proposed = await propose(
      run,
      'longer-timeout',
      { ...SEED_BLOCK, prompt: 'Use a test timeout of 120 s.' },
      'The suite takes 90 s because it builds first, so the 60 s timeout is the cause.',
    );

    expect(proposed.outcome).toBe('proposed');
    expect(
      proposed.outcome === 'proposed' &&
        memory.candidates.get(proposed.candidateId)?.search?.hiding,
    ).toEqual([
      {
        kind: 'raised-limit',
        verdict: 'needs-a-person',
        field: 'prompt',
        quote: 'Use a test timeout of 120 s.',
      },
    ]);
  });

  it('tells the agent why a change can’t be written into the station’s file, before a replay is paid for', async () => {
    await seeded();
    const run = activeRun();
    const before = memory.events.length;

    drift = async (_line, _station, candidate) =>
      candidate
        ? {
            kind: 'unwritable',
            repository: 'acme/platform',
            path: 'main.tf',
            reason: 'The value holds a comment.',
          }
        : { kind: 'matches' };

    await expect(propose(run, 'one')).resolves.toMatchObject({
      outcome: 'invalid',
      problems: [
        {
          reason:
            "can't be written into main.tf in acme/platform, so Spotlight doesn't replay it. A person would be told: “The value holds a comment.” Don't edit that file yourself: propose a change that leaves this part as it is",
        },
      ],
    });
    expect(memory.events).toHaveLength(before);
    expect(theSearch().iterations[0]?.unwritable).toBe(
      'The value holds a comment.',
    );

    drift = MATCHES;
    await expect(propose(run, 'one')).resolves.toMatchObject({
      outcome: 'proposed',
    });
  });

  it('takes a change that can’t be written into the station’s file once a person asked for the search, and names the reason when only Spotlight did', async () => {
    const asked = (requestedBy: UserId | null) =>
      SearchAsk.of({
        id: CandidateId.of('ask_firmer'),
        name: CandidateName.searched('firmer'),
        hypothesis: Hypothesis.of('A firmer prompt keeps it on task.'),
        requestedBy,
        from: 1,
      });
    const started = await start({ asked: asked(null) });

    await delivered();
    await replayed(started.seedReplayId, () => true, 0.5);
    drift = async (_line, _station, candidate) =>
      candidate
        ? {
            kind: 'unwritable',
            repository: 'acme/platform',
            path: 'main.tf',
            reason: 'The value holds a comment.',
          }
        : { kind: 'matches' };
    await expect(propose(activeRun(), 'one')).resolves.toMatchObject({
      outcome: 'invalid',
    });

    const search = theSearch();

    expect(search.unwritableFor(search.asks[0])).toBe(
      'The value holds a comment.',
    );

    await runEnds(activeRun());
    expect(
      itemAt(
        suppliers.dispatch.searchesDispatched,
        suppliers.dispatch.searchesDispatched.length - 1,
      )?.briefing,
    ).toContain(
      "could not write an earlier candidate of this search into the station's config file: “The value holds a comment.”",
    );

    memory = new InMemoryReplays();
    memory.startsPlannedReplays = true;
    await memory.setRepository.add(
      withAcceptedChanges(suppliers.insights, aSet(10)),
    );

    const theirs = await start({ asked: asked(UserId.of('user_1')) });

    await delivered();
    await replayed(theirs.seedReplayId, () => true, 0.5);
    await expect(propose(activeRun(), 'one')).resolves.toMatchObject({
      outcome: 'proposed',
    });
  });

  it('takes a change beside a prompt that can’t be written, when the proposal has that prompt with its accents stored the other way', async () => {
    const live = await suppliers.configs.live(
      STATION.lineId,
      STATION.stationId,
    );

    suppliers.configs.live = async () => ({
      ...present(live),
      block: StationBlock.of({ ...SEED_BLOCK, prompt: 'Pr\u00fcfe es.' }),
    });
    await seeded();
    drift = async (_line, _station, candidate) =>
      !candidate || candidate.value.prompt === 'Pr\u00fcfe es.'
        ? { kind: 'matches' }
        : {
            kind: 'unwritable',
            repository: 'acme/platform',
            path: 'main.tf',
            reason: 'Terraform computes `prompt`.',
          };

    await expect(
      propose(activeRun(), 'smaller', {
        ...SEED_BLOCK,
        prompt: 'Pru\u0308fe es.',
        model: 'opus',
      }),
    ).resolves.toMatchObject({ outcome: 'proposed' });
    await expect(
      propose(activeRun(), 'other', {
        ...SEED_BLOCK,
        prompt: 'Pru\u0302fe es.',
        model: 'opus',
      }),
    ).resolves.toMatchObject({ outcome: 'invalid' });
  });

  it('takes a proposal for a file that no edit can be written into, as a person searches it anyway', async () => {
    await seeded();

    drift = async () => ({
      kind: 'unwritable',
      repository: 'acme/platform',
      path: 'main.tf',
      reason: 'The file does not parse.',
    });

    await expect(propose(activeRun(), 'one')).resolves.toMatchObject({
      outcome: 'proposed',
    });
  });

  it('takes a proposal that can be written though the file differs from the live config', async () => {
    await seeded();

    drift = async () => ({
      kind: 'drifted',
      repository: 'acme/platform',
      path: 'main.tf',
      fields: ['judge'],
    });
    await expect(propose(activeRun(), 'one')).resolves.toMatchObject({
      outcome: 'proposed',
    });

    // Only the field that the change writes differs.
    drift = async (_line, _station, candidate) =>
      candidate
        ? {
            kind: 'drifted',
            repository: 'acme/platform',
            path: 'main.tf',
            fields: ['prompt'],
          }
        : { kind: 'matches' };
    await expect(propose(activeRun(), 'two')).resolves.toMatchObject({
      outcome: 'proposed',
    });
  });

  it('rejects a proposal past the iteration’s candidates, and one from a run that is no longer the active run of the search', async () => {
    await seeded();
    const run = activeRun();

    await propose(run, 'one');
    await propose(run, 'two');

    await expect(propose(run, 'three')).rejects.toMatchObject({
      kind: 'conflict',
    });
    await expect(propose('elsewhere', 'four')).rejects.toMatchObject({
      kind: 'not-found',
      message: 'This run is no longer the active run of the search',
    });

    await runEnds(run);

    await expect(propose(run, 'five')).rejects.toMatchObject({
      kind: 'not-found',
    });
  });
});

describe('a search running its course', () => {
  it('runs its next iteration once the last one’s run and replays ended, holds out only its frontier, then finishes', async () => {
    await seeded();
    const first = activeRun();
    const strong = await propose(first, 'strong');
    const weak = await propose(first, 'weak');

    if (strong.outcome !== 'proposed' || weak.outcome !== 'proposed') {
      throw new Error('the proposals were rejected');
    }

    await runEnds(first);

    expect(suppliers.dispatch.searchesDispatched).toHaveLength(1);

    await replayed(strong.replayId, () => true, 0.25);
    await replayed(weak.replayId, (original) => original.endsWith('_9'));

    expect(suppliers.dispatch.searchesDispatched).toHaveLength(2);

    const second = activeRun();

    await runEnds(second);

    const search = theSearch();

    expect(search.current).toBe('holding-out');
    expect(search.stopReason).toBe('iterations-spent');
    expect(search.heldOut.map((each) => each.candidateId.value)).toEqual([
      strong.candidateId,
    ]);

    const heldOutReplay = memory.replays.get(
      search.heldOut[0]?.replay.replayId.value ?? '',
    );

    expect(heldOutReplay?.originals.map((each) => each.value).sort()).toEqual(
      search.split.heldOutRuns.map((each) => each.value).sort(),
    );

    await replayed(heldOutReplay?.id.value ?? '', () => true);

    expect(theSearch().current).toBe('finished');

    const scores = scoresOf(
      theSearch(),
      [...memory.replays.values()].map((each) => each.outcome()),
      0.05,
    );
    const strongest = scores.candidates.find(
      (each) => each.candidateId.value === strong.candidateId,
    );

    expect(strongest?.heldOutScore).toBe(1);
  });

  it('cancels its agent run and stops its replays once its search policy is turned off', async () => {
    await seeded();
    const run = activeRun();
    const proposed = await propose(run, 'firmer');

    await turnedOff();
    await delivered();

    expect(theSearch().stopReason).toBe('turned-off');
    expect(suppliers.dispatch.cancelledSearchRuns).toEqual([run]);
    expect(
      proposed.outcome === 'proposed' &&
        memory.replays.get(proposed.replayId)?.current,
    ).toBe('stopped');
  });
});

describe('SearchVisibilities', () => {
  it('shows a search run the searched tasks and every candidate’s run on them, the seed’s included, and never a held-out task', async () => {
    await seeded();
    const run = activeRun();
    const proposed = await propose(run, 'firmer');

    if (proposed.outcome !== 'proposed') {
      throw new Error('the proposal was rejected');
    }

    await replayed(proposed.replayId, () => true);

    const search = theSearch();
    const visibility = await new SearchVisibilities(
      memory.searchRepository,
      memory.candidateRepository,
      memory.replayRepository,
    ).of(run);
    const heldOut = search.split.heldOutRuns.map((each) => each.value);

    expect(visibility.stationId).toBe(STATION.stationId.value);
    expect([...visibility.heldOutTasks].sort()).toEqual(
      search.split.heldOut.map((each) => each.taskId.value).sort(),
    );
    expect([...visibility.shownOriginals].sort()).toEqual(
      search.split.searchedRuns.map((each) => each.value).sort(),
    );
    expect(visibility.candidates.map((each) => each.name)).toEqual([
      'seed',
      'firmer',
    ]);
    expect(visibility.seedBlock).toEqual(SEED_BLOCK);
    for (const candidate of visibility.candidates) {
      expect(candidate.runs).toHaveLength(candidate.name === 'seed' ? 21 : 7);
      expect(
        candidate.runs.some((each) => heldOut.includes(each.original)),
      ).toBe(false);
      expect(candidate.runs.every((each) => each.succeeded === true)).toBe(
        true,
      );
    }
  });

  it('hands a search run each replay’s verdict and what to improve, never the judge’s reasons or the checks that failed', async () => {
    const live = await liveFrom(suppliers.configs)();
    const RUBRIC_PHRASE = 'drain the queue without dropping a job';
    suppliers.configs.live = async () => ({
      ...live,
      scoring: CandidateScoring.of({
        checksChanges: true,
        judge: JUDGE,
        rubricVersion: RubricVersion.of('c'.repeat(64)),
      }),
    });
    const started = await start();

    await delivered();
    const seed = memory.replays.get(started.seedReplayId);

    if (!seed) {
      throw new Error('no seed replay');
    }

    const failedChecks = ChangeChecks.of([
      {
        repository: 'api',
        state: 'failed',
        skip: null,
        failedAt: ['npm test -- --grep drain'],
        spent: ModelSpent.of([], 0),
      },
    ]);
    const reserved = seed.reserving(
      slots(seed.entries.length),
      runIds(),
      new Date(),
    );
    await memory.replayRepository.save(
      reserved.entries.reduce((held, entry, at) => {
        const run = present(entry.run);

        return held
          .confirm(run, FINGERPRINT, NOW)
          .recordRunEnd(run, endOf('completed'))
          .measure(run, measuresOf(0.5), later(61_000))
          .recordReview(run, failedChecks, null, later(62_000))
          .recordVerdict(
            run,
            JudgeVerdict.of({
              claimResults: [false, true],
              claims: [...JUDGE.claims],
              passThreshold: 1,
              model: 'judge/model',
              reference: true,
              reasons: [
                {
                  text: `It does not ${RUBRIC_PHRASE}.`,
                  steps: [2],
                  hunks: [],
                  claim: 0,
                },
              ],
              guidance: at % 2 === 0 ? 'Finish taken jobs first.' : null,
            }),
            later(63_000),
          );
      }, reserved),
    );
    await delivered();

    const visibility = await new SearchVisibilities(
      memory.searchRepository,
      memory.candidateRepository,
      memory.replayRepository,
    ).of(activeRun());
    const runs = visibility.candidates.flatMap((each) => each.runs);
    const written = JSON.stringify(visibility);

    expect(runs.length).toBeGreaterThan(1);
    expect(written).not.toContain(RUBRIC_PHRASE);
    expect(written).not.toContain('npm test');
    for (const each of runs) {
      expect(each.verdict).toBe('fail');
      expect(each.reasons).toEqual(['check-failed', 'judge-failed']);
    }
    expect(new Set(runs.map((each) => each.guidance))).toEqual(
      new Set(['Finish taken jobs first.', DEFAULT_GUIDANCE]),
    );
    expect(
      memory.replays
        .get(started.seedReplayId)
        ?.entries.flatMap((each) => each.verdict?.reasons ?? [])
        .every((each) => each.text.includes(RUBRIC_PHRASE)),
    ).toBe(true);
  });

  it('sees no search for a run no search ran', async () => {
    await expect(
      new SearchVisibilities(
        memory.searchRepository,
        memory.candidateRepository,
        memory.replayRepository,
      ).of('run_1'),
    ).rejects.toThrow(UnknownSearchRunError);
  });
});

describe('DeleteSearches', () => {
  it('deletes every search of a deleted team, and cancels its active run', async () => {
    await seeded();
    const run = activeRun();

    memory.events.length = 0;

    await deleting().ofTeam(TeamId.of('team_2'));
    expect(memory.searches.size).toBe(1);

    await deleting().ofTeam(STATION.teamId);
    expect(memory.searches.size).toBe(0);

    const [deleted] = memory.events.filter(
      (each): each is SearchDeleted => each instanceof SearchDeleted,
    );

    expect(deleted.runToCancel?.value).toBe(run);
    await deleting().cancelRunOf(deleted);
    expect(suppliers.dispatch.cancelledSearchRuns).toEqual([run]);
  });

  it('ends the search of a set whose station left its line', async () => {
    await seeded();

    await deleting().stationGone(theSearch().setId);

    expect(theSearch().stopReason).toBe('station-gone');
  });
});

describe('RecordSearchProgress', () => {
  it('closes an iteration that proposed nothing only once its late usage came, and charges an unpriced run its limit', async () => {
    await seeded({ ...BUDGET, iterations: 3 });
    const first = activeRun();

    await runEnds(first, 'completed', null);

    expect(theSearch().activeRun).toBeNull();
    expect(suppliers.dispatch.searchesDispatched).toHaveLength(1);

    const before = theSearch().spent;

    await progress().usageRecorded(first, ModelSpent.of([], 1));
    await delivered();

    expect(
      theSearch().spent.equals(before.plus(theSearch().ceilingSplit.agentRun)),
    ).toBe(true);
    expect(suppliers.dispatch.searchesDispatched).toHaveLength(2);

    const second = activeRun();
    const charged = theSearch().spent;

    await runEnds(second, 'completed', NO_SPEND);

    expect(theSearch().spent.equals(charged)).toBe(true);
    expect(theSearch().iterations[1]?.agentSpent?.unpriced).toBe(0);
  });

  it('charges a search again for a replay whose spend changed after it ended', async () => {
    const started = await start({ budget: BUDGET });

    await delivered();

    const planned = present(memory.replays.get(started.seedReplayId));

    const first = replayedAs(planned, () => 'completed', 0.5);

    await memory.replayRepository.save(first);
    await delivered();

    const before = theSearch().spent;
    const spentMore = replayedAs(planned, () => 'completed', 1);

    memory.replays.set(started.seedReplayId, spentMore);
    await progress().replaySpendChanged(
      new ReplaySpendChanged(
        spentMore.id,
        spentMore.workspaceId,
        theSearch().id,
      ),
    );

    expect(spentMore.spent.amount).toBeGreaterThan(first.spent.amount);
    expect(theSearch().spent.amount).toBeCloseTo(
      before.amount + spentMore.spent.amount - first.spent.amount,
    );
  });

  it('closes an iteration whose run was cancelled before it started without waiting for its usage', async () => {
    await seeded({ ...BUDGET, iterations: 3 });
    const first = activeRun();

    await runEnds(first, 'cancelled', null);

    expect(theSearch().iterations.map((each) => each.current)).toEqual([
      'failed',
      'running',
    ]);
  });
});

describe('AdvanceSearches', () => {
  it('sees a replay end, a run end and its unknown usage, and an unclaimed run left too long', async () => {
    await seeded({ ...BUDGET, iterations: 3 });
    const first = activeRun();
    const proposed = await propose(first, 'firmer');

    if (proposed.outcome !== 'proposed') {
      throw new Error('the proposal was rejected');
    }

    const replay = memory.replays.get(proposed.replayId);

    await memory.replayRepository.save(
      replayedAs(present(replay), () => 'completed', 0.5),
    );
    memory.events.splice(0);
    suppliers.dispatch.runStatuses.set(first, {
      run: present(theSearch().activeRun),
      phase: 'ended',
      failed: false,
      started: true,
      queuedAt: new Date(NOW.getTime() - 30 * 60_000),
      endedAt: new Date(NOW.getTime() - 16 * 60_000),
    });
    await progress().usageRecorded(first, ModelSpent.of([], 1));

    await advancing().processDue();

    const iteration = theSearch().iterations[0];

    expect(iteration.current).toBe('ended');
    expect(iteration.proposals[0].replay.end).toBe('finished');
    expect(iteration.agentSpent?.unpriced).toBe(1);
    expect(theSearch().iterations).toHaveLength(2);

    const second = theSearch().activeRun;

    suppliers.dispatch.runStatuses.set(second?.value ?? '', {
      run: present(second),
      phase: 'queued',
      failed: true,
      started: false,
      queuedAt: new Date(NOW.getTime() - 61 * 60_000),
      endedAt: null,
    });

    suppliers.dispatch.unclaimed = { outcome: 'claimed' };

    await advancing().processDue();

    expect(theSearch().iterations[1]?.current).toBe('running');
    expect(theSearch().iterations[1]?.agentSpent).toBeNull();

    suppliers.dispatch.unclaimed = { outcome: 'cancelled', started: true };

    await advancing().processDue();

    expect(suppliers.dispatch.cancelledUnclaimed).toEqual([second?.value]);
    expect(theSearch().iterations[1]?.current).toBe('failed');
    expect(theSearch().iterations[1]?.agentSpent).toBeNull();
    expect(theSearch().awaitingAgentSpend.map((each) => each.number)).toEqual([
      2,
    ]);
  });

  const endedLongAgo = (run: string) =>
    suppliers.dispatch.runStatuses.set(run, {
      run: RunId.of(run),
      phase: 'ended',
      failed: false,
      started: true,
      queuedAt: new Date(NOW.getTime() - 30 * 60_000),
      endedAt: new Date(NOW.getTime() - 16 * 60_000),
    });

  it('waits for the usage of an agent run that ended long ago, and assumes nothing it spent', async () => {
    await seeded({ ...BUDGET, iterations: 3 });
    const first = activeRun();
    const before = theSearch().spent;

    endedLongAgo(first);
    await advancing().processDue();

    expect(theSearch().iterations[0]?.agentSpent).toBeNull();
    expect(theSearch().awaitingAgentSpend.map((each) => each.number)).toEqual([
      1,
    ]);
    expect(theSearch().spent.equals(before)).toBe(true);
  });

  it('counts what an agent run spent once, however often its usage is announced', async () => {
    await seeded({ ...BUDGET, iterations: 3 });
    const first = activeRun();
    const before = theSearch().spent;

    endedLongAgo(first);
    await progress().usageRecorded(
      first,
      ModelSpent.of([Money.of(3, 'USD')], 0),
    );
    await progress().usageRecorded(
      first,
      ModelSpent.of([Money.of(3, 'USD')], 0),
    );
    await progress().usageRecorded(
      first,
      ModelSpent.of([Money.of(9, 'USD')], 0),
    );
    await advancing().processDue();

    expect(theSearch().spent.equals(before.plus(Money.of(3, 'USD')))).toBe(
      true,
    );
    expect(theSearch().iterations).toHaveLength(2);
  });

  it('counts an agent run whose usage is unknown as one unpriced run', async () => {
    await seeded({ ...BUDGET, iterations: 3 });
    const first = activeRun();
    const before = theSearch().spent;

    endedLongAgo(first);
    await progress().usageRecorded(first, ModelSpent.of([], 1));
    await advancing().processDue();

    expect(theSearch().iterations[0]?.agentSpent?.unpriced).toBe(1);
    expect(
      theSearch().spent.equals(before.plus(theSearch().ceilingSplit.agentRun)),
    ).toBe(true);
  });

  it('fails an iteration whose never-started run it cancelled, with nothing spent', async () => {
    await seeded({ ...BUDGET, iterations: 3 });
    const first = activeRun();

    suppliers.dispatch.runStatuses.set(first, {
      run: present(theSearch().activeRun),
      phase: 'queued',
      failed: true,
      started: false,
      queuedAt: new Date(NOW.getTime() - 61 * 60_000),
      endedAt: null,
    });

    await advancing().processDue();

    expect(suppliers.dispatch.cancelledUnclaimed).toEqual([first]);
    expect(theSearch().iterations[0]?.current).toBe('failed');
    expect(theSearch().iterations[0]?.agentSpent?.unpriced).toBe(0);
    expect(theSearch().iterations).toHaveLength(2);
  });

  it('waits for a planned replay to start, however often it looks before, and ends it only once its started row is gone', async () => {
    await seeded({ ...BUDGET, iterations: 3 });
    memory.startsPlannedReplays = false;
    const proposed = await propose(activeRun(), 'firmer');

    if (proposed.outcome !== 'proposed') {
      throw new Error('the proposal was rejected');
    }

    await advancing().processDue();
    await progress().reconcile(theSearch(), []);

    expect(theSearch().proposals[0]?.replay.hasEnded).toBe(false);

    await new StartSearchReplays(
      memory.searchRepository,
      memory.replayRepository,
      memory.candidateRepository,
      memory.setRepository,
      memory.sides,
      CLOCK,
      TRANSACTION,
      judgesReading(),
    ).planned(
      new SearchReplaysPlanned(
        theSearch().id,
        theSearch().workspaceId,
        [ReplayId.of(proposed.replayId)],
        theSearch().station.lineId,
      ),
    );
    await advancing().processDue();

    expect(theSearch().proposals[0]?.replay.hasEnded).toBe(false);

    memory.replays.delete(proposed.replayId);
    await advancing().processDue();

    expect(theSearch().proposals[0]?.replay.end).toBe('deleted');
  });

  it('counts a started search replay whose row is gone as ended with nothing spent', async () => {
    await seeded({ ...BUDGET, iterations: 3 });
    const proposed = await propose(activeRun(), 'firmer');

    if (proposed.outcome !== 'proposed') {
      throw new Error('the proposal was rejected');
    }

    await advancing().processDue();
    memory.replays.delete(proposed.replayId);
    await advancing().processDue();

    expect(theSearch().proposals[0]?.replay.end).toBe('deleted');
    expect(theSearch().proposals[0]?.replay.spent?.amount).toBe(0);
  });

  it('stops the replays an ended search left running', async () => {
    await seeded();
    const proposed = await propose(activeRun(), 'firmer');

    if (proposed.outcome !== 'proposed') {
      throw new Error('the proposal was rejected');
    }

    await turnedOff();
    memory.events.splice(0);

    expect(memory.replays.get(proposed.replayId)?.current).toBe('queued');

    await advancing().processDue();

    expect(memory.replays.get(proposed.replayId)?.current).toBe('stopped');
  });

  it('cancels the runs of the replays it stops, and those of one that was stopped before, at the next look, though no news of the stop comes', async () => {
    await seeded();
    const proposed = await propose(activeRun(), 'firmer');

    if (proposed.outcome !== 'proposed') {
      throw new Error('the proposal was rejected');
    }

    const waiting = present(memory.replays.get(proposed.replayId));
    const running = waiting.reserving(slots(2), runIds(), NOW);

    for (const replay of [
      running,
      running.stop(
        NOW,
        ChangeActor.spotlight(running.workspaceId),
        'search-ended',
      ),
    ]) {
      memory.replays.set(proposed.replayId, replay);
      suppliers.dispatch.cancelled = [];
      await turnedOff();
      memory.events.splice(0);

      await advancing().processDue();

      expect(memory.replays.get(proposed.replayId)?.current).toBe('stopped');
      expect(suppliers.dispatch.cancelled.map((each) => each.run)).toEqual(
        running.runsInFlight.map((each) => each.value),
      );
    }
  });

  // A candidate's replay that reached its ceiling with two runs going.
  const atItsCeiling = async (): Promise<Replay> => {
    await seeded();
    const proposed = await propose(activeRun(), 'firmer');

    if (proposed.outcome !== 'proposed') {
      throw new Error('the proposal was rejected');
    }

    await memory.replayRepository.save(
      present(memory.replays.get(proposed.replayId))
        .reserving(slots(2), runIds(), NOW)
        .spentSoFarAt(Money.of(100, 'USD'), Money.of(1, 'USD'), NOW),
    );
    await delivered();

    const over = present(memory.replays.get(proposed.replayId));

    expect(over.current).toBe('ceiling-reached');
    expect(over.runsInFlight).toHaveLength(2);
    expect(theSearch().unendedReplays).toEqual([]);

    return over;
  };

  const cancelledRuns = () =>
    suppliers.dispatch.cancelled.map((each) => each.run);

  it('leaves the runs of a replay that reached its ceiling to their end when the team changes its judge, as a search that goes on does', async () => {
    const over = await atItsCeiling();

    await advancing().processDue();
    await memory.searchRepository.save(theSearch().judgeChanged(NOW));
    await delivered();
    await advancing().processDue();

    expect(memory.replays.get(over.id.value)).toBe(over);
    expect(cancelledRuns()).toEqual([]);
  });

  it.each([
    ['a person stops its search', 'the news'],
    ['a person stops its search', 'the next look'],
    ['its searches are turned off', 'the news'],
    ['its searches are turned off', 'the next look'],
  ])(
    'cancels the runs of a replay that reached its ceiling once %s, by %s, and the replay keeps its end',
    async (why, by) => {
      const over = await atItsCeiling();

      if (why === 'a person stops its search') {
        await stopping(theSearch().id.value);
      } else {
        await turnedOff();
      }
      if (by === 'the news') {
        await delivered();
      } else {
        memory.events.splice(0);
        await advancing().processDue();
      }

      expect(cancelledRuns()).toEqual(
        over.runsInFlight.map((each) => each.value),
      );
      expect(memory.replays.get(over.id.value)).toBe(over);
      expect(over.wasStopped).toBe(false);
    },
  );

  it('cancels the runs of a replay at its ceiling at a later look when the first cancellation failed, and looks for them no more after a day', async () => {
    const over = await atItsCeiling();
    const cancel = suppliers.dispatch.cancel;

    await stopping(theSearch().id.value);
    memory.events.splice(0);
    suppliers.dispatch.cancel = async () => {
      throw new Error('The database is busy');
    };
    await advancing().processDue();
    suppliers.dispatch.cancel = cancel;

    expect(cancelledRuns()).toEqual([]);

    await advancing().processDue();

    expect(cancelledRuns()).toEqual(
      over.runsInFlight.map((each) => each.value),
    );
    expect(
      await memory.searchRepository.advancing(
        new Date(present(theSearch().endedAt).getTime()),
      ),
    ).toEqual([]);
  });

  it('still books what a run cancelled at the ceiling cost', async () => {
    const over = await atItsCeiling();
    const [run] = over.runsInFlight;

    await stopping(theSearch().id.value);
    await delivered();

    const before = theSearch().spent;

    memory.replays.set(
      over.id.value,
      over
        .confirm(run, FINGERPRINT, NOW)
        .recordRunEnd(
          run,
          RunEnd.of({
            result: 'failed',
            failure: null,
            stopped: true,
            asked: false,
            next: null,
            at: later(60_000),
          }),
        )
        .measure(run, measuresOf(0.7), later(61_000)),
    );
    await progress().replaySpendChanged(
      new ReplaySpendChanged(over.id, over.workspaceId, theSearch().id),
    );

    expect(memory.replays.get(over.id.value)?.current).toBe('ceiling-reached');
    expect(theSearch().spent.amount).toBeCloseTo(before.amount + 0.7);
  });

  it('cancels the agent run an ended search left going, though all its replays ended, and looks for it no more after a day', async () => {
    await seeded();
    const agent = activeRun();

    suppliers.dispatch.runStatuses.set(agent, {
      run: RunId.of(agent),
      phase: 'running',
      failed: false,
      started: true,
      queuedAt: NOW,
      endedAt: null,
    });
    await turnedOff();
    memory.events.splice(0);

    expect(theSearch().unendedReplays).toEqual([]);

    await advancing().processDue();

    expect(suppliers.dispatch.cancelledSearchRuns).toEqual([agent]);

    const day = 24 * 60 * 60_000;

    expect(
      await memory.searchRepository.advancing(
        agentsLeftSince(new Date(NOW.getTime() + day - 1)),
      ),
    ).toHaveLength(1);
    expect(
      await memory.searchRepository.advancing(
        agentsLeftSince(new Date(NOW.getTime() + day)),
      ),
    ).toEqual([]);
  });
});

describe('a pattern search its seed cuts short', () => {
  it('leaves a calibrating seed replaying to its end, so the station’s reading is not paid for again; a seed that does not calibrate stops', async () => {
    for (const calibrates of [true, false]) {
      memory.searches.clear();
      memory.schedules.clear();

      const set = memory.sets.get('set_1');

      if (!set) {
        throw new Error('no set to search');
      }

      const started = await start({
        calibrates,
        aim: PatternAim.of({
          code: '{"mode":"failing-tool-call","failure":"f"}',
          shows: 'The run calls bash, and the call fails',
          gate: 'yes',
          tasks: set.entries.slice(0, 3).map((each) => each.taskId),
          runs: [],
        }),
        asked: SearchAsk.of({
          id: CandidateId.of('ask_pattern'),
          name: CandidateName.searched('pattern'),
          hypothesis: Hypothesis.of('The agents keep failing a bash call.'),
          requestedBy: UserId.of('user_asking'),
          from: 1,
        }),
      });
      await delivered();

      const ended = theSearch().reproduced(
        { tasks: 3, shown: 1, scored: 6, otherShown: 0, otherScored: 0 },
        NOW,
        searchRunIds(),
      );

      await memory.searchRepository.save(ended);
      await delivered();
      await cancelling().leftOver(
        ended,
        await memory.replayRepository.ofSearch(ended.id),
      );

      expect(ended.stopReason).toBe('not-replay-provable');
      expect(memory.replays.get(started.seedReplayId)?.isDispatching).toBe(
        calibrates,
      );
    }
  });
});

describe('a search while judging is held', () => {
  it('is refused before anything runs, so nothing is spent that cannot be judged', async () => {
    await expect(
      start({ reading: () => ({ status: 'unset' }) }),
    ).rejects.toThrow("Set the team's judge in Terraform.");

    expect(memory.searches.size).toBe(0);
    expect(suppliers.dispatch.searchesDispatched).toHaveLength(0);
  });

  it('holds a planned replay, never failing it, and starts it once the team’s judge is set again', async () => {
    await seeded({ ...BUDGET, iterations: 3 });
    memory.startsPlannedReplays = false;
    const proposed = await propose(activeRun(), 'firmer');

    if (proposed.outcome !== 'proposed') {
      throw new Error('the proposal was rejected');
    }

    let reading: JudgeReading = { status: 'unset' };
    const replays = startingWhen(() => reading);

    await replays.planned(
      new SearchReplaysPlanned(
        theSearch().id,
        theSearch().workspaceId,
        [ReplayId.of(proposed.replayId)],
        theSearch().station.lineId,
      ),
    );

    expect(memory.replays.has(proposed.replayId)).toBe(false);
    expect(theSearch().proposals[0]?.replay.hasEnded).toBe(false);

    reading = { status: 'set', judge: A_JUDGE, profile: A_JUDGE_PROFILE };
    await replays.judgeChanged(theSearch().station.teamId);

    expect(memory.replays.has(proposed.replayId)).toBe(true);
  });

  it('starts a held replay on a later look at the search too, when no word of the judge comes', async () => {
    await seeded({ ...BUDGET, iterations: 3 });
    memory.startsPlannedReplays = false;
    const proposed = await propose(activeRun(), 'firmer');

    if (proposed.outcome !== 'proposed') {
      throw new Error('the proposal was rejected');
    }

    await advancing(() => ({ status: 'unset' })).processDue();
    expect(memory.replays.has(proposed.replayId)).toBe(false);

    await advancing().processDue();
    const started = memory.replays.get(proposed.replayId);

    await advancing().processDue();

    expect(started?.isDispatching).toBe(true);
    expect(memory.replays.get(proposed.replayId)).toBe(started);
  });
});
