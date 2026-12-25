import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import { AutoSearches } from '@replays/application/services/auto-searches.service';
import { CheckSearchReadiness } from '@replays/application/services/check-search-readiness.service';
import {
  FakeSuppliers,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  liveFrom,
  QUIET,
  refreshingFor,
  withAcceptedChanges,
  snapshotsFor,
  stepsFor,
  TRANSACTION,
  calibrationsFor,
} from '@replays/application/services/replays.fake-spec';
import { SearchSchedules } from '@replays/application/services/search-schedules.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import { StartSearch } from '@replays/application/services/start-search.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { LineSearchBudget } from '@replays/domain/aggregates/line-search-budget.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import { StationSearchSkipped } from '@replays/domain/events/station-search-skipped.event';
import {
  aReplay,
  aSearch,
  aSet,
  BY,
  candidateOf,
  concludedAll,
  endOf,
  JUDGE,
  later,
  LIVE_FINGERPRINT,
  LIVE_HASHES,
  NOW,
  measuresOf,
  replayedAs,
  runIds,
  searchRunIds,
  sha256,
  slots,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { monthCeilingsOf } from '@replays/domain/services/search-month';
import { nextMonthStartOf } from '@replays/domain/services/search-schedule';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import type { SourceDrift } from '@replays/domain/value-objects/source-drift';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const DAY = 24 * 60 * 60 * 1000;

const HOUR = 60 * 60 * 1000;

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

// A calibration of the live config whose runs the judge marked a second time.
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

  memory.replays.delete('replay_calibration');
  if (!(await memory.candidateRepository.find(live.id))) {
    await memory.candidateRepository.add(live);
  }
  await memory.replayRepository.add(
    judged.entries.reduce(
      (built, entry, place) =>
        built.recordRejudgment(present(entry.run), verdictOf(secondOf(place))),
      judged,
    ),
  );
};

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let pullRequests: InMemoryConfigPullRequests;
let now: Date;
let policy: SearchPolicy;
let scoring: CandidateScoring;
let standard: CalibrationStandard;
let drift: SourceDrift;
let driftsRead: number;

const clock: ClockPort = { now: () => now, sleep: async () => {} };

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

const readiness = () =>
  new CheckSearchReadiness(
    memory.setRepository,
    memory.searchRepository,
    new SetHealths(
      suppliers.configs,
      memory.replayRepository,
      memory.candidateRepository,
    ),
    suppliers.dispatch,
    calibrationsFor(memory, suppliers, standard),
    memory.months(),
    { sha256 },
    IDS,
    clock,
  );

const auto = () =>
  new AutoSearches(
    memory.scheduleRepository,
    memory.setRepository,
    memory.searchRepository,
    pullRequests,
    refreshingFor(memory, suppliers),
    readiness(),
    new StartSearch(
      snapshotsFor(memory, suppliers),
      stepsFor(memory, suppliers, clock),
      memory.setRepository,
      memory.searchRepository,
      memory.scheduleRepository,
      memory.budgetRepository,
      memory.months(),
      { sha256 },
      IDS,
      clock,
      TRANSACTION,
      judgesReading(),
      memory.replayRepository,
    ),
    suppliers.configs,
    clock,
    TRANSACTION,
    QUIET,
    {
      of: async () => {
        driftsRead += 1;
        return drift;
      },
    },
  );

const acceptedSince = (count: number) =>
  Array.from({ length: count }, (_, at) => {
    const run = `accepted_since_${at}`;
    suppliers.insights.acceptedLater.set(run, `accepted_${run}`);

    return {
      runId: RunId.of(run),
      taskId: TaskId.of(`task_since_${at}`),
      stationId: STATION.stationId,
      unreplayableReason: null,
      reason: null,
      sentBackOnly: false,
      replyToFirstAsk: null,
      title: `Title of ${run}`,
      state: 'completed' as const,
      endedAt: NOW,
      origin: null,
    };
  });

const schedules = () =>
  new SearchSchedules(
    memory.scheduleRepository,
    memory.searchRepository,
    suppliers.configs,
    TRANSACTION,
    clock,
    QUIET,
  );

const schedule = (): StationSearchSchedule => {
  const found = memory.schedules.get(STATION.stationId.value);

  if (!found) {
    throw new Error('the station has no search schedule');
  }

  return found;
};

const searches = (): Search[] =>
  [...memory.searches.values()].sort(
    (one, other) => one.startedAt.getTime() - other.startedAt.getTime(),
  );

const stopAll = async () => {
  for (const each of searches().filter((one) => one.isActive)) {
    await memory.searchRepository.save(each.turnOff(now));
  }
  for (const each of memory.replays.values()) {
    if (each.isInProgress) {
      await memory.replayRepository.save(each.stop(now, BY, 'search-ended'));
    }
  }
};

beforeEach(async () => {
  drift = { kind: 'matches' };
  driftsRead = 0;
  memory = new InMemoryReplays();
  memory.startsPlannedReplays = true;
  suppliers = new FakeSuppliers();
  pullRequests = new InMemoryConfigPullRequests();
  now = NOW;
  policy = policyOf();
  scoring = CHECKED;
  standard = CalibrationStandard.of({ refuses: false });
  suppliers.configs.live = async () => ({
    lineKey: 'delivery',
    block: StationBlock.of({ key: 'build', name: 'Build', kind: 'work' }),
    fingerprint: LIVE_FINGERPRINT,
    agentFingerprint: LIVE_FINGERPRINT,
    scoring,
    hashes: LIVE_HASHES,
    threshold: null,
    search: policy,
    agent: SearchAgent.of({
      harness: 'claude-code',
      model: 'opus',
      effort: null,
    }),
  });

  const set = aSet(10);

  await memory.setRepository.add(withAcceptedChanges(suppliers.insights, set));
  await memory.scheduleRepository.add(
    StationSearchSchedule.create({
      station: STATION,
      setId: set.id,
      at: NOW,
    }),
  );
  memory.events.splice(0);
});

describe('AutoSearches', () => {
  it('starts a search on schedule with the station’s live agent and the policy’s budget, and records the tasks it searched', async () => {
    await auto().processDue();

    const [search] = searches();

    expect(search.trigger).toBe('schedule');
    expect(search.agent?.harness).toBe('claude-code');
    expect(search.agent?.model).toBe('opus');
    expect(search.budget.iterations).toBe(2);
    expect(search.budget.ceiling).toEqual(Money.ceiling(10, 'USD'));
    expect(schedule().lastStartedAt).toEqual(NOW);
    expect(schedule().checkAfter).toEqual(new Date(NOW.getTime() + 3 * DAY));
    expect(
      schedule()
        .searchedTasks.map((each) => each.value)
        .sort(),
    ).toEqual(search.split.searched.map((each) => each.taskId.value).sort());
  });

  it('seeds a new live config without its own live runs where the standard only warns (DOP-43)', async () => {
    memory.liveRunsOfConfig = {
      onConfig: 0,
      onOtherConfigs: 30,
      latestCosts: [],
      newestAt: null,
    };

    await auto().processDue();

    expect(searches().map((each) => each.calibrates)).toEqual([true]);
  });

  it('calibrates a new set with the seed of its first search, and not again while the set and the live config stay, each seed three repeats a run', async () => {
    await auto().processDue();

    const [first] = searches();
    const seed = present(memory.replays.get(first.seed.replay.replayId.value));

    expect(first.calibrates).toBe(true);
    expect(seed.calibration).toBe(true);
    expect(seed.repeats).toBe(3);
    expect(seed.ceiling).toEqual(first.ceilingSplit.seedReplay);

    await memory.replayRepository.save(
      replayedAs(seed, () => 'completed', 0.001),
    );
    await memory.searchRepository.save(first.turnOff(now));
    now = new Date(NOW.getTime() + 8 * DAY);
    await auto().processDue();

    const [, second] = searches();

    expect(second.calibrates).toBe(false);
    expect(memory.replays.get(second.seed.replay.replayId.value)?.repeats).toBe(
      3,
    );
    expect(
      memory.replays.get(second.seed.replay.replayId.value)?.calibration,
    ).toBe(false);
  });

  describe('when the standard refuses a station whose replays do not track live', () => {
    const calibrated = (succeeded: number) =>
      memory.calibrationRepository.add(
        StationCalibration.measured({
          station: STATION,
          setId: aSet(10).id,
          fingerprint: LIVE_FINGERPRINT,
          rubricVersion: null,
          replayId: ReplayId.of('replay_calibration'),
          figures: figuresOf({
            runs: 20,
            succeeded,
            pairedTasks: 10,
            uncorrectedTasks: 10,
            discordantTasks: 1,
          }),
          at: NOW,
        }),
      );

    beforeEach(() => {
      standard = CalibrationStandard.of({});
    });

    it('skips, saying so, while replay success on the accepted tasks is below the standard', async () => {
      await calibrated(6);

      await auto().processDue();

      expect(searches()).toEqual([]);
      expect(schedule().lastSkip?.reason).toBe('replay-off-live');
    });

    it('reuses a reading that tracks live, so the seed does not buy the calibration again (R11-P3-31)', async () => {
      await calibrated(18);

      await auto().processDue();

      const [search] = searches();

      expect(search.calibrates).toBe(false);
      expect(
        memory.replays.get(search.seed.replay.replayId.value)?.calibration,
      ).toBe(false);
    });

    it('looks again in an hour while a growth replays, though the reading tracks live and its gate says go', async () => {
      await calibrated(18);
      vi.spyOn(
        memory.replayRepository,
        'dispatchingAtStation',
      ).mockImplementation(async () => [
        aReplay({
          id: 'replay_growth',
          candidate: candidateOf('live'),
          repeats: 2,
          runSubset: [RunId.of('original_0')],
          grows: 'replay_calibration',
        }),
      ]);

      await auto().processDue();

      expect(searches()).toEqual([]);
      expect(schedule().lastSkip).toBeNull();
      expect(schedule().checkAfter).toEqual(
        new Date(now.getTime() + 60 * 60_000),
      );
    });

    it('starts once it tracks live, and starts a station never measured, whose seed measures it', async () => {
      await auto().processDue();

      expect(searches()).toHaveLength(1);

      await stopAll();
      await calibrated(18);
      now = new Date(NOW.getTime() + 8 * DAY);
      await auto().processDue();

      expect(searches()).toHaveLength(2);
    });

    it('skips while the set has too few tasks to bound a loss at the line’s margin, sized from the measured discordance', async () => {
      await calibrated(18);
      policy = policyOf({ catastropheMargin: 0.1 });

      await auto().processDue();

      expect(searches()).toEqual([]);
      expect(schedule().lastSkip?.reason).toBe('control-underpowered');

      const set = await memory.setRepository.ofStation(STATION.stationId);
      const ready = await readiness().check({
        set: present(set),
        schedule: schedule(),
        policy,
        stationAgent:
          (await suppliers.configs.live(STATION.lineId, STATION.stationId))
            ?.agent ?? null,
        iterations: policy.iterations,
        agentless: false,
      });

      // DOP-74: the refusal says how many control tasks gate (b) has and needs.
      expect(ready).toMatchObject({
        kind: 'skip',
        control: { tasks: 10, margin: 0.1 },
      });

      policy = policyOf();
      now = new Date(NOW.getTime() + 8 * DAY);
      await auto().processDue();

      expect(searches()).toHaveLength(1);
    });

    // The live config's calibration replay of a set of this many tasks, which read too few tasks twice.
    const readTooFewOn = async (tasks: number) => {
      policy = policyOf({ ceiling: 40, monthlyCeiling: 100 });

      const live = candidateOf(
        'live',
        'candidate_live',
        null,
        null,
        LIVE_FINGERPRINT,
      );

      await memory.candidateRepository.add(live);
      await memory.replayRepository.add(
        concludedAll(
          aReplay({
            id: 'replay_capped',
            count: tasks,
            candidate: live,
            calibration: true,
            repeats: 2,
          }),
        ),
      );
      await memory.calibrationRepository.add(
        StationCalibration.measured({
          station: STATION,
          setId: aSet(10).id,
          fingerprint: LIVE_FINGERPRINT,
          rubricVersion: null,
          replayId: ReplayId.of('replay_capped'),
          figures: figuresOf({
            runs: 12,
            succeeded: 12,
            pairedTasks: 6,
            uncorrectedTasks: 6,
            discordantTasks: 0,
          }),
          at: NOW,
        }),
      );
    };

    it('starts with a caveat at a station whose reading misses its bar within sampling error, where nothing can grow it (DOP-49)', async () => {
      await calibrated(13);

      await auto().processDue();

      expect(searches()).toHaveLength(1);
    });

    it('first replays the set’s tasks a borderline reading did not read, and waits for them (DOP-49)', async () => {
      const live = candidateOf(
        'live',
        'candidate_live',
        null,
        null,
        LIVE_FINGERPRINT,
      );
      const configs = suppliers.configs.live;

      // Its replay priced the live config at 1 USD a run: 10 tasks twice and 4 in flight fit the seed's share.
      policy = policyOf({ ceiling: 55, monthlyCeiling: 100 });
      suppliers.configs.live = async (...args) => {
        const config = await configs(...args);

        return (
          config && {
            ...config,
            threshold: ReplayThreshold.of({
              maxRegressions: 0,
              ceiling: 5,
              currency: 'USD',
              minGain: 0.05,
            }),
          }
        );
      };
      await memory.candidateRepository.add(live);
      await memory.replayRepository.add(
        concludedAll(
          aReplay({
            id: 'replay_calibration',
            count: 8,
            candidate: live,
            repeats: 2,
          }),
        ),
      );
      await calibrated(13);

      await auto().processDue();

      const growth = [...memory.replays.values()].find(
        (each) => each.grows !== null,
      );

      expect(searches()).toEqual([]);
      expect(schedule().lastSkip?.reason).toBe('calibrating');
      expect(growth?.grows?.value).toBe('replay_calibration');
      expect(growth?.runSubset?.map((each) => each.value)).toEqual([
        'original_8',
        'original_9',
      ]);
    });

    it('grows no borderline reading for a search its month cannot hold, and skips for the month', async () => {
      const live = candidateOf(
        'live',
        'candidate_live',
        null,
        null,
        LIVE_FINGERPRINT,
      );
      const configs = suppliers.configs.live;

      // The 55 USD search ceiling the line writes is more than its 50 USD month.
      policy = policyOf({ ceiling: 55, monthlyCeiling: 50 });
      suppliers.configs.live = async (...args) => {
        const config = await configs(...args);

        return (
          config && {
            ...config,
            threshold: ReplayThreshold.of({
              maxRegressions: 0,
              ceiling: 5,
              currency: 'USD',
              minGain: 0.05,
            }),
          }
        );
      };
      await memory.candidateRepository.add(live);
      await memory.replayRepository.add(
        concludedAll(
          aReplay({
            id: 'replay_calibration',
            count: 8,
            candidate: live,
            repeats: 2,
          }),
        ),
      );
      await calibrated(13);

      await auto().processDue();

      expect(searches()).toEqual([]);
      expect(schedule().lastSkip?.reason).toBe('monthly-ceiling');
      expect(
        [...memory.replays.values()].some((each) => each.grows !== null),
      ).toBe(false);
    });

    it('skips, once a replay scored too few tasks twice, instead of seeding again', async () => {
      await readTooFewOn(10);

      await auto().processDue();

      expect(searches()).toEqual([]);
      expect(schedule().lastSkip?.reason).toBe('replay-uncalibrated');
    });

    it('measures again with its seed once the set grew past the one that read too few tasks, with no person asking', async () => {
      await readTooFewOn(8);
      // Its replay priced the live config at 1 USD a run: 10 tasks twice and 4 in flight fit the seed's share.
      policy = policyOf({ ceiling: 55, monthlyCeiling: 100 });

      await auto().processDue();

      expect(searches().map((each) => each.calibrates)).toEqual([true]);
    });

    it('skips a station never measured whose seed share cannot replay the fewest tasks twice at what the live config last cost a run, instead of seeding', async () => {
      const pricedAt = async (perRun: number) => {
        const live = candidateOf(
          'live',
          'candidate_live',
          null,
          null,
          LIVE_FINGERPRINT,
        );

        memory.replays.clear();
        await memory.candidateRepository.add(live);
        await memory.replayRepository.add(
          replayedAs(
            Replay.start({
              judge: A_TEAM_JUDGE,
              id: ReplayId.of('replay_priced'),
              set: aSet(10).snapshot,
              candidate: live.asReplayed,
              baseline: true,
              ceiling: Money.ceiling(100, 'USD'),
              at: NOW,
              by: BY,
            }),
            () => 'completed',
            perRun,
          ),
        );
      };

      await pricedAt(2.08);
      await auto().processDue();

      expect(searches()).toEqual([]);
      expect(schedule().lastSkip?.reason).toBe('ceiling-too-low');

      await pricedAt(0.1);
      now = new Date(NOW.getTime() + 8 * DAY);
      await auto().processDue();

      expect(searches()).toHaveLength(1);
      expect(searches()[0].calibrates).toBe(true);
    });

    it('sizes the search’s ceiling from its plan when the line leaves it out, instead of skipping it as too low (R11 F1)', async () => {
      const live = candidateOf(
        'live',
        'candidate_live',
        null,
        null,
        LIVE_FINGERPRINT,
      );

      policy = policyOf({ ceilingSized: true, monthlyCeiling: 1_000 });
      await memory.candidateRepository.add(live);
      await memory.replayRepository.add(
        replayedAs(
          Replay.start({
            judge: A_TEAM_JUDGE,
            id: ReplayId.of('replay_priced'),
            set: aSet(10).snapshot,
            candidate: live.asReplayed,
            baseline: true,
            ceiling: Money.ceiling(100, 'USD'),
            at: NOW,
            by: BY,
          }),
          () => 'completed',
          2.08,
        ),
      );

      await auto().processDue();

      const [search] = searches();
      const ceiling = search.budget.ceiling.amount;

      expect(search.calibrates).toBe(true);
      expect(Number.isInteger(ceiling)).toBe(true);
      expect(ceiling).toBeGreaterThan(45.76);
    });

    it('sizes a search to fewer candidates within half its month, and skips until next month when its smallest outgrows the month (R11-P3-28, R11-P3-31)', async () => {
      const live = candidateOf(
        'live',
        'candidate_live',
        null,
        null,
        LIVE_FINGERPRINT,
      );

      await memory.candidateRepository.add(live);
      await memory.replayRepository.add(
        replayedAs(
          Replay.start({
            judge: A_TEAM_JUDGE,
            id: ReplayId.of('replay_priced'),
            set: aSet(10).snapshot,
            candidate: live.asReplayed,
            baseline: true,
            ceiling: Money.ceiling(100, 'USD'),
            at: NOW,
            by: BY,
          }),
          () => 'completed',
          2.08,
        ),
      );

      // Its plan needs 188 USD with both iterations, and 139 USD with one.
      policy = policyOf({ ceilingSized: true, monthlyCeiling: 100 });
      await auto().processDue();

      expect(schedule().lastSkip?.reason).toBe('monthly-ceiling');
      // Its smallest plan is more than the whole 100 USD month, so it waits for next month, not a day (R11-P3-31).
      expect(schedule().checkAfter).toEqual(
        new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() + 1, 1)),
      );
      expect(searches()).toEqual([]);

      // Half of 400 USD holds both iterations, but a search admitted and not started yet holds 250 USD of it.
      policy = policyOf({ ceilingSized: true, monthlyCeiling: 400 });
      now = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() + 1, 1));
      await memory.budgetRepository.opened(
        LineSearchBudget.open({
          lineId: STATION.lineId,
          workspaceId: STATION.workspaceId,
          teamId: STATION.teamId,
          at: now,
        }).admit(
          {
            searchId: SearchId.of('search_admitted'),
            ceiling: Money.of(250, 'USD'),
            pool: 'search',
            admittedAt: now,
          },
          STATION.stationId,
          monthCeilingsOf(policy, Money.none('USD')),
          {
            searches: [],
            judged: new Map(),
            canaryExtra: Money.none('USD'),
            judgeProposals: Money.none('USD'),
            calibrationJudging: Money.none('USD'),
            secondJudgings: Money.none('USD'),
          },
        ),
      );
      await auto().processDue();

      const [search] = searches();

      expect(search.budget.iterations).toBe(1);
      expect(search.budget.ceiling).toEqual(Money.of(139, 'USD'));
      // It keeps the plan its policy asked for, so its end can say it was sized down.
      expect(search.budget.sizedFrom).toEqual({
        iterations: 2,
        perIteration: 2,
      });
    });

    it('looks again at once, not next month, when the line raises the monthly_ceiling a refusal named (R11-P3-31)', async () => {
      const live = candidateOf(
        'live',
        'candidate_live',
        null,
        null,
        LIVE_FINGERPRINT,
      );

      await memory.candidateRepository.add(live);
      await memory.replayRepository.add(
        replayedAs(
          Replay.start({
            judge: A_TEAM_JUDGE,
            id: ReplayId.of('replay_priced'),
            set: aSet(10).snapshot,
            candidate: live.asReplayed,
            baseline: true,
            ceiling: Money.ceiling(100, 'USD'),
            at: NOW,
            by: BY,
          }),
          () => 'completed',
          2.08,
        ),
      );
      policy = policyOf({ ceilingSized: true, monthlyCeiling: 100 });
      await auto().processDue();

      expect(schedule().checkAfter.getTime()).toBeGreaterThan(NOW.getTime());

      // The team sets monthly_ceiling in Terraform: the line changes, and its schedules are due again.
      policy = policyOf({ ceilingSized: true, monthlyCeiling: 400 });
      await schedules().lineChanged(STATION.lineId);

      expect(schedule().checkAfter).toEqual(NOW);

      await auto().processDue();

      expect(searches()).toHaveLength(1);
    });

    it('looks again the next day, not next month, at a sized search another admission took the room of after it was sized (R11-P3-28)', async () => {
      const live = candidateOf(
        'live',
        'candidate_live',
        null,
        null,
        LIVE_FINGERPRINT,
      );

      await memory.candidateRepository.add(live);
      await memory.replayRepository.add(
        replayedAs(
          Replay.start({
            judge: A_TEAM_JUDGE,
            id: ReplayId.of('replay_priced'),
            set: aSet(10).snapshot,
            candidate: live.asReplayed,
            baseline: true,
            ceiling: Money.ceiling(100, 'USD'),
            at: NOW,
            by: BY,
          }),
          () => 'completed',
          2.08,
        ),
      );

      policy = policyOf({ ceilingSized: true, monthlyCeiling: 400 });
      await memory.budgetRepository.opened(
        LineSearchBudget.open({
          lineId: STATION.lineId,
          workspaceId: STATION.workspaceId,
          teamId: STATION.teamId,
          at: now,
        }).admit(
          {
            searchId: SearchId.of('search_meanwhile'),
            ceiling: Money.of(250, 'USD'),
            pool: 'search',
            admittedAt: now,
          },
          STATION.stationId,
          monthCeilingsOf(policy, Money.none('USD')),
          {
            searches: [],
            judged: new Map(),
            canaryExtra: Money.none('USD'),
            judgeProposals: Money.none('USD'),
            calibrationJudging: Money.none('USD'),
            secondJudgings: Money.none('USD'),
          },
        ),
      );
      // Readiness sized it before the other search was admitted.
      memory.budgetRepository.of = () => Promise.resolve(null);

      await auto().processDue();

      expect(searches()).toEqual([]);
      expect(schedule().lastSkip?.reason).toBe('monthly-ceiling');
      expect(schedule().checkAfter).toEqual(new Date(NOW.getTime() + DAY));
    });

    describe('a written month that second judgings alone keep a search out of', () => {
      const secondJudgingsOut = (runs: number) => {
        memory.judgings = {
          secondJudgingsOut: async () =>
            Array.from({ length: runs }, (_, at) => ({
              runId: RunId.of(`judged_${at}`),
              searchId: null,
            })),
        };
      };

      beforeEach(() => {
        policy = policyOf({ ceiling: 10, monthlyCeiling: 15 });
      });

      it('looks again in an hour, not next month, and starts once the verdicts are in', async () => {
        // 40 runs hold 6 USD, which leaves 9 of the 15.
        secondJudgingsOut(40);
        await auto().processDue();

        expect(searches()).toEqual([]);
        expect(schedule().lastSkip?.reason).toBe('monthly-ceiling');
        expect(schedule().checkAfter).toEqual(new Date(NOW.getTime() + HOUR));

        secondJudgingsOut(0);
        now = new Date(NOW.getTime() + HOUR);
        await auto().processDue();

        expect(searches()).toHaveLength(1);
      });

      it('looks again in an hour too when they were asked for after the search was sized', async () => {
        memory.beforeMonthLock = async () => secondJudgingsOut(40);
        await auto().processDue();

        expect(searches()).toEqual([]);
        expect(schedule().lastSkip?.reason).toBe('monthly-ceiling');
        expect(schedule().checkAfter).toEqual(new Date(NOW.getTime() + HOUR));
      });

      it('waits for the next month as before when the search would not fit without them either', async () => {
        policy = policyOf({ ceiling: 10, monthlyCeiling: 9 });
        secondJudgingsOut(40);
        await auto().processDue();

        expect(searches()).toEqual([]);
        expect(schedule().checkAfter).toEqual(nextMonthStartOf(NOW));
      });
    });

    it('waits an hour, without seeding, while a live config that replaced another has too few live runs of its own to price its calibration (DOP-43)', async () => {
      memory.liveRunsOfConfig = {
        onConfig: 0,
        onOtherConfigs: 30,
        latestCosts: [],
        newestAt: null,
      };

      await auto().processDue();

      expect(searches()).toEqual([]);
      expect(schedule().lastSkip?.reason).toBe('awaiting-live-runs');
      expect(schedule().checkAfter).toEqual(new Date(NOW.getTime() + HOUR));

      // Its own live runs cost about 2.08 USD, where the replaced config's cost about 0.14.
      memory.liveRunsOfConfig = {
        onConfig: 3,
        onOtherConfigs: 30,
        latestCosts: [2.08, 2.08, 2.08].map((each) => Money.of(each, 'USD')),
        newestAt: null,
      };
      now = new Date(NOW.getTime() + 2 * HOUR);
      await auto().processDue();

      expect(searches()).toEqual([]);
      expect(schedule().lastSkip?.reason).toBe('ceiling-too-low');
    });

    it('waits while another replay of the live config measures it', async () => {
      const live = candidateOf(
        'live',
        'candidate_live',
        null,
        null,
        LIVE_FINGERPRINT,
      );

      await calibrated(6);
      await memory.candidateRepository.add(live);
      await memory.replayRepository.add(
        Replay.start({
          judge: A_TEAM_JUDGE,
          id: ReplayId.of('replay_measuring'),
          set: aSet(10).snapshot,
          candidate: live.asReplayed,
          baseline: false,
          ceiling: Money.ceiling(5, 'USD'),
          repeats: 2,
          at: NOW,
          by: BY,
        }),
      );

      await auto().processDue();

      expect(searches()).toEqual([]);
      expect(schedule().lastSkip?.reason).toBe('calibrating');
    });
  });

  it('skips as too low a ceiling that covers a plain seed but not a calibrating one', async () => {
    policy = policyOf({ ceiling: 1 });

    await auto().processDue();

    expect(searches()).toEqual([]);
    expect(schedule().lastSkip?.reason).toBe('ceiling-too-low');
  });

  it('skips as too low a ceiling whose seed share cannot reach enough tasks at what the live config costs a run', async () => {
    const live = candidateOf(
      'live',
      'candidate_live',
      null,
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

    await auto().processDue();

    expect(searches()).toEqual([]);
    expect(schedule().lastSkip?.reason).toBe('ceiling-too-low');
  });

  it('still starts a search whose ceiling just pays for enough paired tasks at what the live config costs a run', async () => {
    const live = candidateOf(
      'live',
      'candidate_live',
      null,
      'npm test',
      LIVE_FINGERPRINT,
    );

    await memory.candidateRepository.add(live);
    await memory.replayRepository.add(
      replayedAs(
        Replay.start({
          judge: A_TEAM_JUDGE,
          id: ReplayId.of('replay_cheap'),
          set: aSet(10).snapshot,
          candidate: live.asReplayed,
          baseline: true,
          ceiling: Money.ceiling(100, 'USD'),
          at: NOW,
          by: BY,
        }),
        (original) => (original.endsWith('1') ? 'completed' : 'failed'),
        0.05,
      ),
    );

    await auto().processDue();

    expect(searches()).toHaveLength(1);
  });

  it('searches with the agent the policy names, over the station’s own', async () => {
    policy = policyOf({
      agent: { harness: 'codex', model: null, effort: 'high' },
    });

    await auto().processDue();

    expect(searches()[0]?.agent?.harness).toBe('codex');
  });

  it('starts on a station alert once the cooldown ended, before the period ends', async () => {
    await auto().processDue();
    await stopAll();

    now = new Date(NOW.getTime() + DAY);
    await memory.scheduleRepository.save(schedule().alerted(now));
    await auto().processDue();

    expect(searches()).toHaveLength(1);
    expect(schedule().lastSkip?.reason).toBe('cooldown');

    now = new Date(NOW.getTime() + 3 * DAY);
    await auto().processDue();

    expect(searches().map((each) => each.trigger)).toEqual([
      'schedule',
      'alert',
    ]);
    expect(schedule().alertPendingSince).toBeNull();
    expect(schedule().lastSkip).toBeNull();
  });

  it('skips a set with too few tasks, and a station with no agent', async () => {
    memory.sets.clear();
    await memory.setRepository.add(
      withAcceptedChanges(suppliers.insights, aSet(4)),
    );
    await auto().processDue();

    expect(schedule().lastSkip?.reason).toBe('set-too-small');

    memory.sets.clear();
    await memory.setRepository.add(
      withAcceptedChanges(suppliers.insights, aSet(10)),
    );
    suppliers.dispatch.invalidAgent = {
      field: 'harness',
      reason: 'is unknown',
    };
    now = new Date(NOW.getTime() + DAY);
    await auto().processDue();

    expect(schedule().lastSkip?.reason).toBe('no-agent');
    expect(searches()).toEqual([]);
  });

  it('gates on the set as a refresh leaves it, so tasks accepted since its last refresh start the search', async () => {
    memory.sets.clear();
    await memory.setRepository.add(
      withAcceptedChanges(suppliers.insights, aSet(4)),
    );
    suppliers.trialableRuns.recent = acceptedSince(6);

    await auto().processDue();

    expect(schedule().lastSkip).toBeNull();
    expect(searches()).toHaveLength(1);
  });

  it('looks again at a set too small once tasks accepted since fill it, without waiting out the skip', async () => {
    memory.sets.clear();
    await memory.setRepository.add(
      withAcceptedChanges(suppliers.insights, aSet(4)),
    );
    await auto().processDue();

    expect(schedule().lastSkip?.reason).toBe('set-too-small');

    suppliers.trialableRuns.recent = acceptedSince(6);
    now = new Date(NOW.getTime() + 20 * 60_000);
    await refreshingFor(memory, suppliers).refreshBefore(schedule().setId);
    await schedules().setChanged(schedule().setId);
    await auto().processDue();

    expect(searches()).toHaveLength(1);
  });

  it('stops starting searches once one more could pass the monthly ceiling of the line', async () => {
    policy = policyOf({ monthlyCeiling: 10, ceiling: 10 });
    await memory.searchRepository.add(
      aSearch({ id: 'search_earlier', set: aSet(10) }).recordReplayEndState(
        ReplayId.of('replay_seed'),
        'stopped',
        { spent: Money.of(1, 'USD'), unpriced: 0 },
        NOW,
        searchRunIds(),
        true,
      ),
    );

    await auto().processDue();

    expect(searches().map((each) => each.id)).toEqual([
      SearchId.of('search_earlier'),
    ]);
    expect(schedule().lastSkip?.reason).toBe('monthly-ceiling');
    expect(schedule().checkAfter).toEqual(
      new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() + 1, 1)),
    );
  });

  it('counts what judging a search’s runs cost against the monthly ceiling', async () => {
    policy = policyOf({ monthlyCeiling: 15, ceiling: 10 });
    await memory.searchRepository.add(
      aSearch({ id: 'search_earlier', set: aSet(10) }).recordReplayEndState(
        ReplayId.of('replay_seed'),
        'stopped',
        { spent: Money.of(1, 'USD'), unpriced: 0 },
        NOW,
        searchRunIds(),
        true,
      ),
    );
    await memory.judgeSpendRepository.record({
      workspaceId: STATION.workspaceId,
      purpose: 'replays.change-judge',
      key: 'judging_1',
      searchId: SearchId.of('search_earlier'),
      spent: Money.of(4.5, 'USD'),
      at: NOW,
    });

    await auto().processDue();

    expect(schedule().lastSkip?.reason).toBe('monthly-ceiling');
  });

  it('sizes a monthly ceiling the line leaves out from what its task runs cost', async () => {
    policy = policyOf({ monthlyCeiling: null, ceiling: 10 });
    memory.liveSpend = 2_000;
    await memory.searchRepository.add(
      aSearch({ id: 'search_earlier', set: aSet(10) }).recordReplayEndState(
        ReplayId.of('replay_seed'),
        'stopped',
        { spent: Money.of(385, 'USD'), unpriced: 0 },
        NOW,
        searchRunIds(),
        true,
      ),
    );

    await auto().processDue();

    expect(searches()).toHaveLength(2);
  });

  it('holds out only tasks no earlier search of the station searched on', async () => {
    await auto().processDue();
    await stopAll();
    now = new Date(NOW.getTime() + 7 * DAY);
    await auto().processDue();

    const [first, second] = searches();
    const searchedFirst = new Set(
      first.split.searched.map((each) => each.taskId.value),
    );

    expect(second.split.heldOut.length).toBeGreaterThanOrEqual(2);
    expect(
      second.split.heldOut.some((each) => searchedFirst.has(each.taskId.value)),
    ).toBe(false);
  });

  it('holds out tasks earlier searches searched on, the earliest first, rather than wait for fresh ones forever (DOP-18)', async () => {
    await memory.scheduleRepository.save(
      schedule()
        .started({
          searched: aSet(10)
            .entries.slice(0, 8)
            .map((each) => each.taskId),
          inSet: aSet(10).entries.map((each) => each.taskId),
          at: new Date(NOW.getTime() - 30 * DAY),
          cooldownMilliseconds: 3 * DAY,
          requestsPerDay: 3,
          searchId: SearchId.of('search_earlier'),
          request: null,
          candidates: [],
        })
        .postponed(NOW),
    );

    await auto().processDue();

    expect(searches()).toHaveLength(1);
    expect(schedule().lastSkip).toBeNull();
  });

  it('skips, spending nothing, a station whose file in the declared source differs from its live config', async () => {
    drift = {
      kind: 'drifted',
      repository: 'acme/platform',
      path: 'teams/core/delivery.tf',
      fields: ['prompt'],
    };
    await auto().processDue();

    expect(schedule().lastSkip?.reason).toBe('source-drifted');
    expect(searches()).toEqual([]);
  });

  it('looks again each period at a station whose judge disagrees with itself, on its gates alone and saying it once, and searches once the judge agrees (DOP-75)', async () => {
    scoring = JUDGED;
    policy = policyOf({
      periodMilliseconds: HOUR,
      ceiling: 40,
      monthlyCeiling: 200,
    });
    await judgedTwice((place) => [place !== 0, place >= 5]);

    await auto().processDue();

    expect(schedule().lastSkip).toEqual({
      reason: 'judge-unstable',
      at: NOW,
      raise: null,
    });
    expect(schedule().checkAfter).toEqual(new Date(NOW.getTime() + HOUR));
    expect(
      memory.events.filter((each) => each instanceof StationSearchSkipped),
    ).toEqual([
      expect.objectContaining({
        reason: 'judge-unstable',
        detail: {
          warning: expect.objectContaining({
            kind: 'judge-unstable',
            agreement: 0.75,
            compared: 20,
            newerAt: null,
          }) as unknown,
          claimFlips: [
            { claim: 'It keeps the order of the jobs.', flipped: 5 },
            {
              claim: 'It drains the queue without dropping a job.',
              flipped: 1,
            },
          ],
        },
      }),
    ]);

    const read = driftsRead;

    memory.events.splice(0);
    now = new Date(NOW.getTime() + HOUR);
    await auto().processDue();

    expect(driftsRead).toBe(read);
    expect(schedule().lastSkip).toEqual({
      reason: 'judge-unstable',
      at: NOW,
      raise: null,
    });
    expect(schedule().checkAfter).toEqual(new Date(now.getTime() + HOUR));
    expect(memory.events).toEqual([]);
    expect(searches()).toEqual([]);

    await judgedTwice(() => [true, true]);
    now = new Date(now.getTime() + HOUR);
    await auto().processDue();

    expect(schedule().lastSkip).toBe(null);
    expect(searches()).toHaveLength(1);
    expect(schedule().lastStartedAt).toEqual(now);
  });

  describe('while a growth of the set replays, which its gate did not see', () => {
    const growths = () => [
      aReplay({
        id: 'replay_growth',
        candidate: candidateOf('live'),
        repeats: 2,
        runSubset: [RunId.of('original_0')],
        grows: 'replay_calibration',
      }),
    ];

    it('looks again in an hour, reserving nothing', async () => {
      vi.spyOn(
        memory.replayRepository,
        'dispatchingAtStation',
      ).mockImplementation(async () => growths());

      await auto().processDue();

      expect(searches()).toEqual([]);
      expect(schedule().lastStartedAt).toBeNull();
      expect(schedule().checkAfter).toEqual(new Date(now.getTime() + HOUR));
    });

    it('starts no search when the growth started only after the start reserved its place', async () => {
      vi.spyOn(memory.replayRepository, 'dispatchingAtStation')
        .mockImplementation(async () => growths())
        .mockImplementationOnce(async () => []);

      await auto().processDue();

      expect(searches()).toEqual([]);
      expect(schedule().lastStartedAt).toBeNull();
      expect(schedule().checkAfter).toEqual(now);
    });
  });

  it('skips while a config pull request of the station is open, and waits while it is searched', async () => {
    await pullRequests.add(
      ConfigPullRequest.pick({
        id: ConfigPullRequestId.of('pr_1'),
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

    await auto().processDue();

    expect(schedule().lastSkip?.reason).toBe('pull-request-open');
    expect(searches()).toEqual([]);

    pullRequests.stored.clear();
    now = new Date(NOW.getTime() + DAY);
    await auto().processDue();
    await memory.scheduleRepository.save(schedule().postponed(now));
    await auto().processDue();

    expect(searches()).toHaveLength(1);
    expect(schedule().checkAfter).toEqual(
      new Date(now.getTime() + 60 * 60_000),
    );
  });

  it('starts no search at a station whose policy is off, and records no skip', async () => {
    policy = policyOf({ enabled: false });

    await auto().processDue();

    expect(searches()).toEqual([]);
    expect(schedule().lastSkip).toBeNull();
    expect(schedule().checkAfter).toEqual(
      new Date(now.getTime() + 24 * 60 * 60_000),
    );
  });

  it('leaves a schedule that changed while Spotlight looked at it due, and does not overwrite it', async () => {
    const live = liveFrom(suppliers.configs);

    suppliers.configs.live = async () => {
      await memory.scheduleRepository.save(schedule().alerted(now));
      suppliers.configs.live = live;
      return live();
    };
    suppliers.dispatch.invalidAgent = {
      field: 'harness',
      reason: 'is unknown',
    };

    await auto().processDue();

    expect(schedule().lastSkip).toBeNull();
    expect(schedule().alertPendingSince).toEqual(NOW);
    expect(schedule().isDue(now)).toBe(true);
  });

  it('waits while the last search of the station still has to pick, or picked and has no pull request yet', async () => {
    const finished = aSearch({
      id: 'search_earlier',
      set: aSet(10),
    }).recordReplayEndState(
      ReplayId.of('replay_seed'),
      'ceiling-reached',
      { spent: Money.of(1, 'USD'), unpriced: 0 },
      NOW,
      searchRunIds(),
      true,
      true,
    );

    expect(finished.awaitsPick).toBe(true);
    await memory.searchRepository.add(finished);
    await auto().processDue();

    expect(searches()).toHaveLength(1);
    expect(schedule().lastSkip).toBeNull();
    expect(schedule().checkAfter).toEqual(
      new Date(NOW.getTime() + 60 * 60_000),
    );
  });

  it('re-checks the monthly ceiling against the line’s search budget, and skips when the budget admitted another search since Spotlight looked', async () => {
    policy = policyOf({ monthlyCeiling: 10, ceiling: 10 });
    const meanwhile = LineSearchBudget.open({
      lineId: STATION.lineId,
      workspaceId: STATION.workspaceId,
      teamId: STATION.teamId,
      at: now,
    }).admit(
      {
        searchId: SearchId.of('search_meanwhile'),
        ceiling: Money.of(10, 'USD'),
        pool: 'search',
        admittedAt: now,
      },
      STATION.stationId,
      monthCeilingsOf(policy, Money.none('USD')),
      {
        searches: [],
        judged: new Map(),
        canaryExtra: Money.none('USD'),
        judgeProposals: Money.none('USD'),
        calibrationJudging: Money.none('USD'),
        secondJudgings: Money.none('USD'),
      },
    );

    await memory.budgetRepository.opened(meanwhile);
    await auto().processDue();

    expect(searches()).toEqual([]);
    expect(schedule().lastSkip?.reason).toBe('monthly-ceiling');
    expect(memory.candidates.size).toBe(0);
  });
});
