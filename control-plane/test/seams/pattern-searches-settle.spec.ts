import { PatternReactions } from '@maintenance/application/events/handlers/pattern-reactions.handler';
import type { FixChecksPort } from '@maintenance/application/ports/fix-checks.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { PatternNoticesPort } from '@maintenance/application/ports/pattern-notices.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { noLessons } from '@maintenance/application/services/brief-lessons.fake-spec';
import type { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import type { DigestRuns } from '@maintenance/application/services/digest-runs.service';
import type { EraseMaintenance } from '@maintenance/application/services/erase-maintenance.service';
import type { FixProofs } from '@maintenance/application/services/fix-proofs.service';
import type { FollowThrough } from '@maintenance/application/services/follow-through.service';
import type { GroupCorrections } from '@maintenance/application/services/group-corrections.service';
import type { LearnLessons } from '@maintenance/application/services/learn-lessons.service';
import type { OutsideChanges } from '@maintenance/application/services/outside-changes.service';
import { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import { noLinking } from '@maintenance/application/services/pattern-linking.fake-spec';
import type { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { UsageDetectionSchedules } from '@maintenance/application/services/usage-detection-schedules.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { memberOf } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { Routes } from '@maintenance/infrastructure/acl/routes.adapter';
import { maintenanceSubscribers } from '@maintenance/presentation/events/maintenance.subscribers';
import type { ProposedMemoriesPort } from '@memory/application/ports/proposed-memories.port';
import type { RetirementProposalsPort } from '@memory/application/ports/retirement-proposals.port';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import { REPLAYS_EVENT_MAPPERS } from '@replays/application/integration-events/replays.event-mappers';
import type { ConfigRevertsPort } from '@replays/application/ports/config-reverts.port';
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import type { CancelSearch } from '@replays/application/services/cancel-search.service';
import { CheckSearchReadiness } from '@replays/application/services/check-search-readiness.service';
import {
  calibrationsFor,
  FakeJudgedRuns,
  FakePulledChanges,
  FakeSuppliers,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  peopleWho,
  QUIET,
  refreshingFor,
  snapshotsFor,
  stepsFor,
  TRANSACTION,
  usageFor,
  withAcceptedChanges,
} from '@replays/application/services/replays.fake-spec';
import { SetHealths } from '@replays/application/services/set-healths.service';
import { StartSearch } from '@replays/application/services/start-search.service';
import { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import { StationSearchRequests } from '@replays/application/services/station-search-requests.service';
import { REPLAY_SET_SIZE } from '@replays/domain/aggregates/replay-set.aggregate';
import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import { StationCalibrationChanged } from '@replays/domain/events/station-calibration-changed.event';
import {
  aSearch,
  aSet,
  JUDGE,
  LIVE_FINGERPRINT,
  LIVE_HASHES,
  NOW,
  searchRunIds,
  STATION,
} from '@replays/domain/replays.fake-spec';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

// What a refused ask takes on the dev stack, at the least.
const QUICK_MS = 3_000;

// So slow that a run is no longer new to the set by the time the patterns have asked.
const SLOW_MS = 10 * MINUTE_MS;

// Far more than it takes to ask each pattern again after each change of a set that settles.
const MOST_ASKS = 300;

// A station that refuses every search, with patterns that each want half of its replay set for their own tasks.
// It asks for the patterns' searches, and delivers each event the asks raise as the outbox does, until none is left.
const aStationWith = async (
  patterns: number,
  { askMs = QUICK_MS, held = REPLAY_SET_SIZE } = {},
) => {
  const tasks = REPLAY_SET_SIZE / 2;
  let now = new Date(NOW.getTime() + DAY_MS);
  const clock = { now: () => now, sleep: async () => {} };
  const memory = new InMemoryReplays();
  const suppliers = new FakeSuppliers();
  const pullRequests = new InMemoryConfigPullRequests();
  const taskOf = (pattern: number, at: number) => `p${pattern}_task_${at}`;
  const ran = Array.from({ length: patterns }, (_, pattern) =>
    Array.from({ length: tasks }, (__, at) => taskOf(pattern, at)),
  ).flat();

  suppliers.trialableRuns.recent = ran.map((task, at) => ({
    runId: RunId.of(`run_of_${task}`),
    taskId: TaskId.of(task),
    stationId: STATION.stationId,
    unreplayableReason: null,
    reason: null,
    sentBackOnly: false,
    replyToFirstAsk: null,
    endedAt: new Date(NOW.getTime() - at * MINUTE_MS),
  }));
  for (const task of ran) {
    suppliers.insights.acceptedLater.set(`run_of_${task}`, `accepted_${task}`);
  }

  const policy = SearchPolicy.of({
    enabled: true,
    monthlyCeiling: 10,
    currency: 'USD',
    ceiling: 10,
    periodMilliseconds: 7 * DAY_MS,
    onAlert: true,
    cooldownMilliseconds: 3 * DAY_MS,
    agent: null,
    iterations: 2,
    repeats: null,
    objective: null,
    requestsPerDay: 3,
  });

  suppliers.configs.live = async () => ({
    lineKey: 'delivery',
    block: StationBlock.of({ key: 'build', name: 'Build', kind: 'work' }),
    fingerprint: LIVE_FINGERPRINT,
    agentFingerprint: LIVE_FINGERPRINT,
    scoring: CandidateScoring.of({
      checksChanges: true,
      judge: JUDGE,
      rubricVersion: RubricVersion.of('e'.repeat(64)),
    }),
    hashes: LIVE_HASHES,
    threshold: null,
    search: policy,
    agent: SearchAgent.of({
      harness: 'claude-code',
      model: null,
      effort: null,
    }),
  });

  const validate = suppliers.configs.validate.bind(suppliers.configs);

  // An ask changes nothing itself: it leaves the change to the search's agent.
  suppliers.configs.validate = async (...args) => {
    const validated = await validate(...args);

    return validated?.ok
      ? { ...validated, hashes: validated.liveHashes }
      : validated;
  };

  const set = withAcceptedChanges(suppliers.insights, aSet(held));

  await memory.setRepository.add(set);
  await memory.scheduleRepository.add(
    StationSearchSchedule.create({ station: STATION, setId: set.id, at: NOW }),
  );
  // A search spent the month, so the station refuses each ask.
  await memory.searchRepository.add(
    aSearch({
      id: 'search_spent',
      set: aSet(10),
      budget: SearchBudget.of({
        iterations: 3,
        perIteration: 2,
        ceiling: Money.ceiling(100, 'USD'),
      }),
    })
      .recordReplayEndState(
        ReplayId.of('replay_seed'),
        'ceiling-reached',
        { spent: Money.of(5, 'USD'), unpriced: 0 },
        NOW,
        searchRunIds(),
        true,
        true,
      )
      .picked({ outcome: 'declined', reason: 'no-candidate' }),
  );
  memory.events.length = 0;

  const refreshing = refreshingFor(
    memory,
    suppliers,
    suppliers.insights,
    new FakePulledChanges(),
    new FakeJudgedRuns(),
    clock,
  );
  const hasher = { sha256: (text: string) => text };
  const tests = new StationChangeTests(
    suppliers.lines,
    suppliers.configs,
    peopleWho(true),
    memory.scheduleRepository,
    memory.setRepository,
    memory.searchRepository,
    memory.candidateRepository,
    pullRequests,
    refreshing,
    new CheckSearchReadiness(
      memory.setRepository,
      memory.searchRepository,
      new SetHealths(
        suppliers.configs,
        memory.replayRepository,
        memory.candidateRepository,
      ),
      suppliers.dispatch,
      calibrationsFor(
        memory,
        suppliers,
        CalibrationStandard.of({ refuses: false }),
        refreshing,
      ),
      memory.months(),
      hasher,
      IDS,
      clock,
    ),
    new StartSearch(
      snapshotsFor(memory, suppliers),
      stepsFor(memory, suppliers, clock),
      memory.setRepository,
      memory.searchRepository,
      memory.scheduleRepository,
      memory.budgetRepository,
      memory.months(),
      hasher,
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
    { of: async () => ({ kind: 'matches' }) },
    partial<CancelSearch>({}),
    usageFor(memory),
    { of: async () => [] },
    QUIET,
  );
  const searches = new StationSearchRequests(
    tests,
    memory.searchRepository,
    pullRequests,
    partial<CanaryRepository>({}),
    memory.candidateRepository,
    clock,
    TRANSACTION,
  );

  const asks: {
    readonly name: string;
    readonly outcome: string;
    readonly changedTheSet: boolean;
    // Whether the set held tasks of the pattern that asked, right after.
    readonly hasTasks: boolean;
  }[] = [];
  const request = searches.request.bind(searches);

  searches.request = async (ask) => {
    if (asks.length === MOST_ASKS) {
      throw new Error(`still asking after ${MOST_ASKS} asks`);
    }

    now = new Date(now.getTime() + askMs);

    const before = memory.sets.get(set.id.value);
    const outcome = await request(ask);
    const after = memory.sets.get(set.id.value);

    asks.push({
      name: ask.name,
      outcome: outcome.outcome,
      changedTheSet: !before || !after || !before.holdsSameRunsAs(after),
      hasTasks:
        after?.entries.some((each) =>
          each.taskId.value.startsWith(
            `p${ask.name.replace('pattern-pattern-', '')}_`,
          ),
        ) ?? false,
    });

    return outcome;
  };

  const stored = new Map(
    Array.from({ length: patterns }, (_, pattern) => {
      const id = `pattern_${pattern}`;
      const members = Array.from({ length: tasks }, (__, at) =>
        memberOf(`${id}_${at}`, taskOf(pattern, at), NOW),
      );
      const [first, ...rest] = members;

      return [
        id,
        rest.reduce(
          (grown, member) => grown.joined(member, true),
          Pattern.ofCorrection({
            id: PatternId.of(id),
            workspaceId: STATION.workspaceId,
            teamId: STATION.teamId,
            lineId: STATION.lineId,
            key: `key-of-${id}`,
            summary: `Agents make mistake ${pattern}`,
            type: 'station',
            member: first,
            surfaces: true,
          }),
        ),
      ] as const;
    }),
  );
  const all = async () => [...stored.values()];
  const build = {
    id: STATION.stationId,
    name: 'Build',
    prompt: null,
    delivers: 'itself' as const,
    deliveryNote: null,
  };
  const line: MaintainedLine = {
    id: STATION.lineId,
    workspaceId: STATION.workspaceId,
    teamId: STATION.teamId,
    name: 'Delivery',
    repositories: [],
    enabled: true,
    files: true,
    searches: true,
    maxOpen: 1,
    searchMaxOpen: 1,
    needsStation: false,
    stationWarning: null,
    stationDelivers: null,
    station: build,
    stations: [build],
    source: null,
  };
  const lines = partial<LinesPort>({ line: async () => line });
  const repository = partial<PatternRepository>({
    find: async (id) => stored.get(id.value) ?? null,
    ofLine: all,
    ofLineLocked: all,
    save: async (pattern) => {
      stored.set(pattern.id.value, pattern);
    },
  });
  const routes = new Routes(
    searches,
    partial<ProposedMemoriesPort>({}),
    partial<RetirementProposalsPort>({}),
    partial<ConfigRevertsPort>({}),
  );
  const filing = new PatternFiling(
    repository,
    partial<CorrectionRepository>({ find: async () => [] }),
    lines,
    partial<WorkPort>({}),
    routes,
    noLessons,
    noLinking,
    clock,
    TRANSACTION,
  );
  const subscribers = maintenanceSubscribers(
    partial<RecordCorrections>({}),
    partial<GroupCorrections>({}),
    partial<FollowThrough>({}),
    new PatternReactions(
      partial<PatternNoticesPort>({}),
      filing,
      partial<WorkPort>({}),
      lines,
      partial<FixChecksPort>({}),
      repository,
      routes,
      partial<OutsideChanges>({}),
      QUIET,
    ),
    partial<EraseMaintenance>({}),
    partial<DigestRuns>({}),
    partial<FixProofs>({}),
    partial<LearnLessons>({}),
    partial<UsageDetectionSchedules>({}),
    partial<CorrectionRetractions>({}),
  ).filter(
    (each) => each.name === 'maintenance.ask-again-after-search-terms-changed',
  );
  const mappers = new IntegrationEventMappers();

  mappers.register(REPLAYS_EVENT_MAPPERS);

  const delivered = async (event: DomainEvent): Promise<void> => {
    for (const published of mappers.of(event, now)) {
      for (const each of subscribers) {
        if (each.kinds.includes(published.kind)) {
          await each.handle(published, anOutboxRecord());
        }
      }
    }
  };

  const deliveredAll = async (): Promise<void> => {
    for (
      let event = memory.events.shift();
      event;
      event = memory.events.shift()
    ) {
      await delivered(event);
    }
  };

  return {
    asks,
    size: (): number => memory.sets.get(set.id.value)?.entries.length ?? 0,
    // A sweep once every refusal has waited out its hour, and all that comes of it.
    swept: async (): Promise<void> => {
      now = new Date(now.getTime() + 60 * MINUTE_MS);
      asks.length = 0;
      await filing.fillSlots(STATION.lineId);
      await deliveredAll();
    },
    calibrationRead: async (): Promise<void> => {
      asks.length = 0;
      memory.events.push(
        new StationCalibrationChanged(
          STATION.workspaceId,
          STATION.lineId,
          STATION.stationId,
        ),
      );
      await deliveredAll();
    },
  };
};

describe('patterns that want more room than a station’s replay set has', () => {
  describe.each([
    ['quick', QUICK_MS],
    ['slow', SLOW_MS],
  ])('with %s asks', (_name, askMs) => {
    it.each([[1], [2], [3], [5], [10]])(
      'are each asked for once in a sweep, though they take each other’s room: %i patterns',
      async (patterns) => {
        const station = await aStationWith(patterns, { askMs });

        await station.swept();

        expect(station.asks.map((each) => each.outcome)).toEqual(
          Array.from({ length: patterns }, () => 'refused'),
        );
        expect(station.asks.every((each) => each.changedTheSet)).toBe(true);
      },
    );
  });

  it('each have tasks of their own in the set when it is their turn, sweep after sweep', async () => {
    const station = await aStationWith(5);

    for (let sweep = 0; sweep < 4; sweep += 1) {
      await station.swept();

      expect(station.asks.map((each) => each.hasTasks)).toEqual(
        Array.from({ length: 5 }, () => true),
      );
    }
  });

  it('are asked for again at once when the set grew, until it is full', async () => {
    const station = await aStationWith(3, { held: 10 });

    await station.swept();

    // The first ask fills the set, so each is asked for once more.
    expect(station.asks).toHaveLength(6);
    expect(station.size()).toBe(REPLAY_SET_SIZE);
  });

  it('are asked for again at once when something else changes, such as the calibration', async () => {
    const station = await aStationWith(3);

    await station.swept();
    await station.calibrationRead();

    expect(station.asks.map((each) => each.name)).toEqual([
      'pattern-pattern-0',
      'pattern-pattern-1',
      'pattern-pattern-2',
    ]);
  });
});
