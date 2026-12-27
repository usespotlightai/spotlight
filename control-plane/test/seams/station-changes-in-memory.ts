// A station kept in memory at which people ask for tests of a change at the same time, with the real services over it.
// Each request goes on only when it is told to, up to its next transaction.
import type {
  StationChangeTestOutcome,
  StationChangeTestRequest,
} from '@replays/application/contracts/station-change-tests.contract';
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
import { CancelSearch } from '@replays/application/services/cancel-search.service';
import { CheckSearchReadiness } from '@replays/application/services/check-search-readiness.service';
import { DeleteSearches } from '@replays/application/services/delete-searches.service';
import { LiveCandidates } from '@replays/application/services/live-candidates.service';
import { PendingSearchSteps } from '@replays/application/services/pending-search-steps.service';
import {
  calibrationsFor,
  FakeSuppliers,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  peopleWho,
  QUIET,
  refreshingFor,
  TRANSACTION,
  usageFor,
  withAcceptedChanges,
} from '@replays/application/services/replays.fake-spec';
import { SetHealths } from '@replays/application/services/set-healths.service';
import { StartSearch } from '@replays/application/services/start-search.service';
import { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import {
  aBudget,
  aSearch,
  aSet,
  BY,
  candidateOf,
  later,
  LIVE_FINGERPRINT,
  LIVE_HASHES,
  NOW,
  sha256,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';

// What the station's day and its line's month have left.
export type Left =
  | 'plenty'
  | 'one request of the day'
  | 'one search of the month';

const REQUESTS_PER_DAY = 5;

const DAY = 24 * 60 * 60_000;

const SCORING = CandidateScoring.of({
  checksChanges: true,
  judge: JudgeCriteria.of({ claims: [] }),
  rubricVersion: null,
});

const LIVE_BLOCK = {
  key: 'build',
  name: 'Build',
  kind: 'work',
  prompt: 'Build it.',
};

const policyFor = (left: Left): SearchPolicy =>
  SearchPolicy.of({
    enabled: true,
    monthlyCeiling: left === 'one search of the month' ? 100 : 1_000,
    currency: 'USD',
    ceiling: 100,
    periodMilliseconds: 7 * DAY,
    onAlert: true,
    cooldownMilliseconds: 3 * DAY,
    agent: null,
    iterations: 3,
    repeats: null,
    objective: null,
    requestsPerDay: REQUESTS_PER_DAY,
  });

// Something that runs until it wants to write, or waits, and again until the next time.
class Turns {
  private waiting: ((fails: boolean) => void) | null = null;
  private reached: () => void = () => {};
  private inside = false;
  // It waits for what another does, not to write.
  waits = false;

  readonly pause = async (): Promise<void> => {
    this.waits = true;
    await new Promise<boolean>((resolve) => {
      this.waiting = resolve;
      this.reached();
    });
  };

  readonly transaction: TransactionPort = {
    inTransaction: async (work) => {
      if (this.inside) {
        return work();
      }

      const fails = await new Promise<boolean>((resolve) => {
        this.waiting = resolve;
        this.reached();
      });

      if (fails) {
        throw new Error('The database is gone.');
      }

      this.inside = true;

      try {
        return await work();
      } finally {
        this.inside = false;
      }
    },
  };

  // Runs what it is given, or what waits, up to the next transaction or to its end.
  async next(
    start: (() => Promise<void>) | null = null,
    fails = false,
  ): Promise<void> {
    const stops = new Promise<void>((resolve) => {
      this.reached = resolve;
    });

    if (start) {
      void start().finally(() => {
        this.reached();
      });
    } else {
      const goOn = this.waiting;

      this.waiting = null;
      this.waits = false;
      if (!goOn) {
        return;
      }
      goOn(fails);
    }
    await stops;
  }
}

type Answer = StationChangeTestOutcome | 'failed';

interface Asking {
  readonly turns: Turns;
  answer: Answer | null;
}

export class AskedStation {
  readonly memory = new InMemoryReplays();
  readonly suppliers = new FakeSuppliers();
  private readonly pullRequests = new InMemoryConfigPullRequests();
  private readonly asking = new Map<number, Asking>();
  private readonly judges = judgesReading();
  private generated = 0;
  private minutes = 1;

  private readonly ids = {
    generate: (): string => {
      this.generated += 1;

      return `made_${this.generated}`;
    },
  };

  private readonly clock = {
    now: () => later(this.minutes * 60_000),
    sleep: async () => {},
  };

  constructor(left: Left = 'plenty') {
    const set = withAcceptedChanges(this.suppliers.insights, aSet(10));

    set.pullEvents();
    this.memory.sets.set(set.id.value, set);
    this.memory.schedules.set(
      STATION.stationId.value,
      this.scheduleWith(
        set.id,
        left === 'one request of the day' ? REQUESTS_PER_DAY - 1 : 0,
      ),
    );
    this.suppliers.configs.live = async () => ({
      lineKey: 'delivery',
      block: StationBlock.of(LIVE_BLOCK),
      fingerprint: LIVE_FINGERPRINT,
      agentFingerprint: LIVE_FINGERPRINT,
      scoring: SCORING,
      hashes: LIVE_HASHES,
      threshold: null,
      search: policyFor(left),
      agent: SearchAgent.of({
        harness: 'claude-code',
        model: null,
        effort: null,
      }),
    });
    this.suppliers.configs.validate = async (_line, _station, block) => {
      const written = StationBlock.of(block);
      const text = JSON.stringify(written.value);
      const unchanged = written.value.prompt === LIVE_BLOCK.prompt;

      return {
        ok: true,
        fingerprint: unchanged
          ? LIVE_FINGERPRINT
          : StationFingerprint.of(sha256(text)),
        hashes: unchanged
          ? LIVE_HASHES
          : StationHashes.of({
              behaviour: sha256(text),
              scoring: sha256(`${text} scored`),
            }),
        liveHashes: LIVE_HASHES,
        scoring: SCORING,
        changedFrom: StationChanges.none(LIVE_FINGERPRINT),
        dependsOn: { harnessProfile: null, skills: [], tools: [] },
        liveDependsOn: { harnessProfile: null, skills: [], tools: [] },
        block: written,
      };
    };
  }

  // Its searches of today ended, each of which counted one request.
  private scheduleWith(
    setId: ReplaySetId,
    counted: number,
  ): StationSearchSchedule {
    const searchId = SearchId.of('search_ended');

    return Array.from({ length: counted }, (_, at) =>
      CandidateId.of(`ended_${at}`),
    ).reduce(
      (schedule, request) =>
        schedule
          .requested({
            searchId,
            request,
            at: NOW,
            requestsPerDay: REQUESTS_PER_DAY,
            ofSearch: () => false,
          })
          .stepConfirmed({ kind: 'join', searchId, request }),
      StationSearchSchedule.create({ station: STATION, setId, at: NOW }),
    );
  }

  // A search the schedule started before today: no request of the day counts for it.
  searchesByItself(): void {
    const search = aSearch({
      set: aSet(10),
      budget: aBudget({ iterations: 3, perIteration: 2, ceiling: 100 }),
    });

    search.pullEvents();
    this.memory.searches.set(search.id.value, search);
    this.memory.candidates.set(
      search.seed.candidateId.value,
      candidateOf(
        'live',
        search.seed.candidateId.value,
        null,
        null,
        LIVE_FINGERPRINT,
        [],
        { prompt: LIVE_BLOCK.prompt },
      ),
    );
  }

  get search(): Search | null {
    return (
      [...this.memory.searches.values()].find((each) => each.holdsStation) ??
      null
    );
  }

  get schedule(): StationSearchSchedule | null {
    return this.memory.schedules.get(STATION.stationId.value) ?? null;
  }

  answerOf(request: number): Answer | null {
    return this.asking.get(request)?.answer ?? null;
  }

  // Whether the request waits to see what became of another one.
  waits(request: number): boolean {
    return this.asking.get(request)?.turns.waits ?? false;
  }

  // The request goes on up to where it next writes, or to its answer. When it fails, it cannot write what it waited to.
  async goesOn(
    request: number,
    asked: StationChangeTestRequest,
    fails = false,
  ): Promise<void> {
    const going = this.asking.get(request);

    if (going) {
      await going.turns.next(null, fails);
      return;
    }

    const turns = new Turns();
    const begun: Asking = { turns, answer: null };

    this.asking.set(request, begun);
    await turns.next(async () => {
      try {
        begun.answer = await this.testsWithin(turns).request(asked);
      } catch {
        begun.answer = 'failed';
      }
    });
  }

  // A person stops the search that runs.
  async stops(): Promise<void> {
    const running = this.search;

    if (running) {
      await this.memory.searchRepository.save(
        running.stop(this.clock.now(), BY),
      );
    }
  }

  // The line is written without the station: its set and its searches hear of it.
  async leaves(): Promise<void> {
    const { memory, suppliers, clock } = this;
    const [set] = memory.sets.values();

    suppliers.lines.station = async () => null;
    suppliers.configs.live = async () => null;
    await memory.setRepository.save(set.stationLeft(clock.now()));
    await new DeleteSearches(
      memory.searchRepository,
      suppliers.dispatch,
      clock,
      TRANSACTION,
    ).stationGone(set.id);
  }

  // Once their time ran out, Spotlight settles the starts and joins that nobody finished.
  async settles(): Promise<void> {
    this.minutes += 11;
    await this.stepsWithin(TRANSACTION).processDue();
  }

  private snapshotsWithin(transaction: TransactionPort): LiveCandidates {
    return new LiveCandidates(
      peopleWho(true),
      this.suppliers.configs,
      this.memory.candidateRepository,
      this.ids,
      this.clock,
      transaction,
      QUIET,
    );
  }

  private stepsWithin(transaction: TransactionPort): PendingSearchSteps {
    return new PendingSearchSteps(
      this.memory.scheduleRepository,
      this.memory.searchRepository,
      this.memory.budgetRepository,
      this.snapshotsWithin(transaction),
      this.clock,
      transaction,
      QUIET,
    );
  }

  private testsWithin({ transaction, pause }: Turns): StationChangeTests {
    const { memory, suppliers, ids } = this;
    const clock = { ...this.clock, sleep: pause };
    const refreshing = refreshingFor(memory, suppliers);
    const refreshed = refreshing.refreshBefore.bind(refreshing);

    // The set is written before a search starts, which is a turn too.
    Object.assign(refreshing, {
      refreshBefore: (...asked: Parameters<typeof refreshed>) =>
        transaction.inTransaction(() => refreshed(...asked)),
    });
    const snapshots = this.snapshotsWithin(transaction);
    const steps = this.stepsWithin(transaction);

    return new StationChangeTests(
      suppliers.lines,
      suppliers.configs,
      peopleWho(true),
      memory.scheduleRepository,
      memory.setRepository,
      memory.searchRepository,
      memory.candidateRepository,
      this.pullRequests,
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
        calibrationsFor(memory, suppliers),
        memory.months(),
        { sha256 },
        ids,
        clock,
      ),
      new StartSearch(
        snapshots,
        steps,
        memory.setRepository,
        memory.searchRepository,
        memory.scheduleRepository,
        memory.budgetRepository,
        memory.months(),
        { sha256 },
        ids,
        clock,
        transaction,
        this.judges,
        usageFor(memory),
      ),
      memory.months(),
      snapshots,
      steps,
      ids,
      clock,
      transaction,
      { of: async () => ({ kind: 'matches' }) },
      new CancelSearch(
        memory.searchRepository,
        memory.replayRepository,
        suppliers.dispatch,
        new CancelReplayRuns(suppliers.dispatch),
        clock,
        transaction,
      ),
      usageFor(memory),
      { of: async () => [] },
      QUIET,
    );
  }
}
