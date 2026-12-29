// The replays, the judgings and the month of one line as two servers share them, with the real services over them that
// ask the judge about a run a second time, record what it says and count what it costs.
//
// It answers by argument and hands out copies, checks the version of what is saved, and keeps what a transaction wrote
// to itself until it ends well: read committed, as in Postgres. A step can come between, at a named point of another
// server's transaction. It refuses a second lock on the month while one is held, where Postgres would wait.
import type { ChangeJudgePort } from '@replays/application/ports/change-judge.port';
import { A_JUDGE_PROFILE } from '@replays/application/ports/judges.fake-spec';
import type { PairJudgePort } from '@replays/application/ports/pair-judge.port';
import { JudgeProposals } from '@replays/application/services/judge-proposals.service';
import { RecordJudgeSpend } from '@replays/application/services/record-judge-spend.service';
import { RecordReplayVerdict } from '@replays/application/services/record-replay-verdict.service';
import {
  FakeSuppliers,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  QUIET,
} from '@replays/application/services/replays.fake-spec';
import { RequestChangeJudging } from '@replays/application/services/request-change-judging.service';
import { RequestReplayRejudging } from '@replays/application/services/request-replay-rejudging.service';
import { SearchMonths } from '@replays/application/services/search-months.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import { ChangeJudged } from '@replays/domain/events/change-judged.event';
import { ChangeJudgingFailed } from '@replays/domain/events/change-judging-failed.event';
import { ReplayRejudgingRequested } from '@replays/domain/events/replay-rejudging-requested.event';
import { ChangeJudgingVersionConflictError } from '@replays/domain/exceptions/change-judging-version-conflict.error';
import { ReplayVersionConflictError } from '@replays/domain/exceptions/replay-version-conflict.error';
import { LIVE_HASHES, STATION } from '@replays/domain/replays.fake-spec';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { ChangeJudgingRepository } from '@replays/domain/repositories/change-judging.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { CalibrationFigures } from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import type { ChangeJudgment } from '@replays/domain/value-objects/change-judgment';
import type { JudgeBudgetWait } from '@replays/domain/value-objects/judge-budget-wait.vo';
import { SECOND_JUDGING } from '@replays/domain/value-objects/judging-attempt';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import {
  changeRoundOf,
  changeSessionOf,
} from '@replays/infrastructure/judging/assist-rounds';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const stateOf = (replay: Replay): Parameters<typeof Replay.rehydrate>[0] => ({
  id: replay.id,
  station: replay.station,
  setId: replay.setId,
  candidateId: replay.candidateId,
  liveCandidate: replay.liveCandidate,
  baseline: replay.baseline,
  checked: replay.checked,
  rubricVersion: replay.rubricVersion,
  scoringHash: replay.scoringHash,
  judgedBy: replay.judgedBy,
  ceiling: replay.ceiling,
  unpricedRate: replay.unpricedRate,
  plannedRate: replay.plannedRate,
  runSubset: replay.runSubset,
  answers: replay.answers,
  repeats: replay.repeats,
  calibration: replay.calibration,
  referenceReplayId: replay.referenceReplayId,
  pairwiseReferenceId: replay.pairwiseReferenceId,
  searchId: replay.searchId,
  patternClaim: replay.patternClaim,
  claimMarks: replay.claimMarks,
  stage: replay.stage,
  entries: replay.entries,
  startedAt: replay.startedAt,
  version: replay.version,
  judgingPart: replay.judgingPart,
});

export const replayAt = (replay: Replay, version: number): Replay =>
  Replay.rehydrate({ ...stateOf(replay), version });

const judgingAt = (judging: ChangeJudging, version: number): ChangeJudging =>
  ChangeJudging.rehydrate({
    runId: judging.runId,
    attempt: judging.attempt,
    workspaceId: judging.workspaceId,
    teamId: judging.teamId,
    criteria: judging.criteria,
    reference: judging.reference,
    referenceStacks: judging.referenceStacks,
    judgedBy: judging.judgedBy,
    queuedAt: judging.queuedAt,
    progress: judging.progress,
    version,
  });

interface Transaction {
  readonly replays: Map<string, Replay>;
  readonly judgings: Map<string, ChangeJudging>;
  readonly events: DomainEvent[];
  readonly added: ChangeJudging[];
  holdsMonth: boolean;
}

// Where a step of another server can come between.
export type Point =
  | 'before the month is locked'
  | 'once the replay is read'
  | 'before a second judging is added';

const ANOTHER_STATION = StationId.of('station_ship');

const judgingKey = (run: RunId, attempt: number): string =>
  `${run.value}|${attempt}`;

export interface Server {
  look(): Promise<void>;
  heard(event: DomainEvent): Promise<void>;
  // What a session that judged the run cost, as often as it is told.
  spent(round: ChangeJudgingRound, amount: number): Promise<void>;
}

export class SharedJudgings {
  readonly one: Server;
  readonly other: Server;
  // Every event that was committed, in order.
  readonly events: DomainEvent[] = [];
  // How often a second judging of each run was ordered: each is a judge session that is paid for.
  readonly ordered = new Map<string, number>();
  // The judge each of them was ordered under.
  readonly orderedUnder: (string | null)[] = [];
  readonly waits = new Map<string, JudgeBudgetWait>();
  // What a service swallowed and only logged.
  readonly warned: string[] = [];
  now: Date;

  private readonly replays = new Map<string, Replay>();
  private readonly judgings = new Map<string, ChangeJudging>();
  private readonly memory = new InMemoryReplays();
  private readonly suppliers = new FakeSuppliers();
  private readonly between = new Map<Point, () => Promise<void>>();
  private readonly clock: ClockPort;
  private readonly configs = partial<StationConfigs>({
    live: async (line, station) =>
      line.equals(STATION.lineId) && station.equals(STATION.stationId)
        ? this.suppliers.configs.live(line, station)
        : null,
  });
  private readonly healths: SetHealths;
  private readonly months: SearchMonths;
  private transaction: Transaction | null = null;
  private monthHeld = false;
  private searchHolds: Money | null = null;

  constructor(
    private readonly set: ReplaySet,
    private readonly live: Candidate,
    private readonly policy: SearchPolicy,
    startsAt: Date,
  ) {
    this.now = startsAt;
    this.clock = { now: () => this.now, sleep: async () => {} };
    this.memory.sets.set(set.id.value, set);
    this.memory.candidates.set(live.id.value, live);
    this.suppliers.lines.search = policy;
    this.suppliers.candidates.live = async () => ({
      lineKey: 'delivery',
      fingerprint: live.fingerprint,
      agentFingerprint: live.fingerprint,
      scoring: live.scoring,
      hashes: LIVE_HASHES,
    });
    this.months = new SearchMonths(
      this.searches,
      this.memory.judgeSpendRepository,
      partial<CanaryRepository>({ ofLineStartedSince: async () => [] }),
      { of: async (_line, _from, _to, currency) => Money.none(currency) },
      this.memory.proposalRepository,
      this.memory.proposalSpendRepository,
      this.memory.replaySpendRepository,
      {
        of: this.memory.budgetRepository.of,
        opened: async (budget) => {
          await this.comesBetween('before the month is locked');

          if (!this.transaction) {
            throw new Error('The month is locked outside a transaction');
          }
          if (this.monthHeld && !this.transaction.holdsMonth) {
            throw new Error('This server would wait for the month');
          }
          this.monthHeld = true;
          this.transaction.holdsMonth = true;

          return this.memory.budgetRepository.opened(budget);
        },
      },
      this.judgingRepository,
    );
    this.healths = new SetHealths(
      this.configs,
      this.replayRepository,
      this.memory.candidateRepository,
    );
    this.one = this.server();
    this.other = this.server();
  }

  // Kept as it is: nothing it recorded so far is heard.
  store(replay: Replay): void {
    this.replays.set(replay.id.value, replayAt(replay, 1));
    this.memory.replays.set(replay.id.value, replay);
  }

  // A replay of another station, of this line or another.
  storeElsewhere(replay: Replay, lineId: LineId): void {
    this.replays.set(
      replay.id.value,
      Replay.rehydrate({
        ...stateOf(replay),
        station: { ...replay.station, lineId, stationId: ANOTHER_STATION },
        version: 1,
      }),
    );
  }

  storeJudging(judging: ChangeJudging): void {
    this.judgings.set(
      judgingKey(judging.runId, judging.attempt),
      judgingAt(judging, 1),
    );
  }

  // Once, the next time a transaction comes to that point.
  onceAt(point: Point, step: () => Promise<void>): void {
    this.between.set(point, step);
  }

  // Runs what is still to come between: the point was never reached.
  async letPass(): Promise<void> {
    for (const point of this.between.keys()) {
      await this.comesBetween(point);
    }
  }

  // Another search of the line, at another station, holds this much of the month, or nothing.
  searchHolding(amount: number | null): void {
    this.searchHolds =
      amount === null ? null : Money.of(amount, this.policy.currency);
  }

  async change(
    id: Replay['id'],
    change: (replay: Replay) => Replay,
  ): Promise<void> {
    await this.transactions.inTransaction(async () => {
      const found = await this.replayRepository.find(id);

      if (found) {
        await this.replayRepository.save(change(found));
      }
    });
  }

  // The judge answers a second judging that is out.
  async answered(run: RunId, judgment: ChangeJudgment): Promise<boolean> {
    const judging = await this.judgingRepository.of(run, SECOND_JUDGING);

    if (!judging?.hasPendingJob) {
      return false;
    }

    await this.transactions.inTransaction(() =>
      this.judgingRepository.save(
        judging.leaseJob(this.now).recordJudgment(judgment, this.now),
      ),
    );

    return true;
  }

  async committed(): Promise<number> {
    const { tally } = await this.months.of(
      STATION.lineId,
      this.policy,
      this.now,
    );

    return Math.round(tally.search.amount * 100);
  }

  judgeRead(): ReturnType<SetHealths['judgeOf']> {
    return this.healths.judgeOf(this.set);
  }

  found(id: Replay['id']): Promise<Replay | null> {
    return this.replayRepository.find(id);
  }

  private async comesBetween(point: Point): Promise<void> {
    const step = this.between.get(point);

    if (!step) {
      return;
    }

    const mine = this.transaction;

    this.between.delete(point);
    this.transaction = null;
    try {
      await step();
    } finally {
      this.transaction = mine;
    }
  }

  private readonly transactions: TransactionPort = {
    inTransaction: async <T>(work: () => Promise<T>): Promise<T> => {
      if (this.transaction) {
        return work();
      }

      const mine: Transaction = {
        replays: new Map(),
        judgings: new Map(),
        events: [],
        added: [],
        holdsMonth: false,
      };

      this.transaction = mine;
      try {
        const result = await work();

        for (const [id, replay] of mine.replays) {
          this.replays.set(id, replay);
          this.memory.replays.set(id, replay);
        }
        for (const [key, judging] of mine.judgings) {
          this.judgings.set(key, judging);
        }
        for (const { runId, judgedBy } of mine.added) {
          this.ordered.set(
            runId.value,
            (this.ordered.get(runId.value) ?? 0) + 1,
          );
          this.orderedUnder.push(judgedBy);
        }
        this.events.push(...mine.events);

        return result;
      } finally {
        this.transaction = null;
        if (mine.holdsMonth) {
          this.monthHeld = false;
        }
      }
    },
  };

  private get writing(): Transaction {
    if (!this.transaction) {
      throw new Error('This is written outside a transaction');
    }

    return this.transaction;
  }

  private allReplays(): readonly Replay[] {
    return [
      ...new Map([
        ...this.replays,
        ...(this.transaction?.replays ?? []),
      ]).values(),
    ].map((each) => replayAt(each, each.version));
  }

  private allJudgings(): ReadonlyMap<string, ChangeJudging> {
    return new Map([...this.judgings, ...(this.transaction?.judgings ?? [])]);
  }

  private readonly replayRepository = partial<ReplayRepository>({
    find: async (id) => {
      const found = this.allReplays().find((each) => each.id.equals(id));

      if (this.transaction?.holdsMonth) {
        await this.comesBetween('once the replay is read');
      }

      return found ?? null;
    },
    ranAs: async (run) =>
      this.allReplays().find((each) => each.ran(run)) ?? null,
    healthSamplesOfSets: async (sets) =>
      this.allReplays().filter(
        (each) =>
          each.healthSampleGroup !== null &&
          sets.some((id) => each.setId.equals(id)),
      ),
    inProgressOfTeam: async (team) =>
      this.allReplays().filter(
        (each) => each.teamId.equals(team) && each.isInProgress,
      ),
    save: async (replay) => {
      const { replays, events } = this.writing;
      const stored =
        replays.get(replay.id.value) ?? this.replays.get(replay.id.value);

      if (stored?.version !== replay.version) {
        throw new ReplayVersionConflictError(replay.id.value);
      }
      events.push(...replay.pullEvents());
      replays.set(replay.id.value, replayAt(replay, replay.version + 1));
    },
  });

  private readonly judgingRepository: Pick<
    ChangeJudgingRepository,
    'of' | 'add' | 'save' | 'secondJudgingsOut'
  > = {
    of: async (run, attempt) => {
      const found = this.allJudgings().get(judgingKey(run, attempt));

      return found ? judgingAt(found, found.version) : null;
    },
    add: async (judging) => {
      const key = judgingKey(judging.runId, judging.attempt);

      if (judging.attempt === SECOND_JUDGING) {
        await this.comesBetween('before a second judging is added');
      }
      if (this.allJudgings().has(key)) {
        throw new ChangeJudgingVersionConflictError(judging.runId.value);
      }

      const { judgings, events, added } = this.writing;

      events.push(...judging.pullEvents());
      judgings.set(key, judgingAt(judging, judging.version));
      if (judging.attempt === SECOND_JUDGING) {
        added.push(judging);
      }
    },
    save: async (judging) => {
      const key = judgingKey(judging.runId, judging.attempt);

      if (this.allJudgings().get(key)?.version !== judging.version) {
        throw new ChangeJudgingVersionConflictError(judging.runId.value);
      }

      const { judgings, events } = this.writing;

      events.push(...judging.pullEvents());
      judgings.set(key, judgingAt(judging, judging.version + 1));
    },
    secondJudgingsOut: async (line, askedAfter) => {
      const replays = this.allReplays();

      return [...this.allJudgings().values()].flatMap((each) => {
        const replay = replays.find((other) => other.ran(each.runId));

        return each.attempt === SECOND_JUDGING &&
          each.hasPendingJob &&
          each.queuedAt > askedAfter &&
          replay?.station.lineId.equals(line)
          ? [{ runId: each.runId, searchId: replay.searchId }]
          : [];
      });
    },
  };

  private readonly searches = partial<SearchRepository>({
    ofLineStartedSince: async (line, since) =>
      this.searchHolds &&
      line.equals(STATION.lineId) &&
      since.getTime() <= this.now.getTime()
        ? [
            partial<Search>({
              id: SearchId.of('search_elsewhere'),
              station: { ...STATION, stationId: ANOTHER_STATION },
              startedAt: this.now,
              holdsStation: true,
              spent: Money.none(this.policy.currency),
              budget: SearchBudget.of({
                iterations: 1,
                perIteration: 1,
                ceiling: this.searchHolds,
              }),
              spendPool: 'search',
            }),
          ]
        : [],
    find: async () => null,
    activeAtStation: async () => null,
  });

  private server(): Server {
    const requests = new RequestChangeJudging(
      partial<ChangeJudgingRepository>(this.judgingRepository),
      this.transactions,
      this.clock,
    );
    const verdicts = new RecordReplayVerdict(
      this.replayRepository,
      this.transactions,
      this.clock,
    );
    const rejudging = new RequestReplayRejudging(
      this.replayRepository,
      requests,
      verdicts,
    );
    const spending = new RecordJudgeSpend(
      partial<ChangeJudgePort>({ roundOf: changeRoundOf }),
      partial<PairJudgePort>({ roundOf: () => null }),
      this.replayRepository,
      this.memory.judgeSpendRepository,
      this.clock,
      this.memory.proposalRepository,
      this.memory.proposalSpendRepository,
      this.memory.replaySpendRepository,
      this.memory.ownWorkRepository,
    );
    const proposals = new JudgeProposals(
      this.memory.proposalRepository,
      this.memory.setRepository,
      this.replayRepository,
      {
        // The station's reading falls short on nothing, so only its judge is looked at; too few of its claims changed to rewrite one.
        statusOf: async (set) =>
          set.id.equals(this.set.id)
            ? {
                kind: 'too-few',
                measuring: null,
                calibration: partial<StationCalibration>({
                  fingerprint: this.live.fingerprint,
                  rubricVersion: this.live.scoring.rubricVersion,
                  figures: partial<CalibrationFigures>({ missedClaims: [] }),
                }),
              }
            : null,
        standard: CalibrationStandard.of({}),
      },
      new UncorrectedRuns(this.suppliers.insights, this.suppliers.corrections),
      this.configs,
      { at: async () => [] },
      this.months,
      new InMemoryConfigPullRequests(),
      this.searches,
      partial<ChangeJudgingRepository>(this.judgingRepository),
      this.suppliers.lines,
      {
        notify: async () => {},
        advise: async () => {},
        adviseUntilEnded: async () => {},
        endAdvice: async () => {},
      },
      { sha256: (text) => text },
      IDS,
      this.clock,
      this.transactions,
      {
        ...QUIET,
        warn: (context) => {
          this.warned.push(String(partial<{ err: unknown }>(context).err));
        },
      },
      this.healths,
      true,
      this.memory.ownWorkRepository,
      {
        atStation: async (station) => this.waits.get(station.value) ?? null,
        atLine: async () => [],
        record: async (wait) => {
          this.waits.set(wait.station.stationId.value, wait);
        },
        clearAtStation: async (station) => {
          this.waits.delete(station.value);
        },
        clearAtLine: async () => {},
        clearOfTeam: async () => {},
      },
      requests,
    );

    return {
      look: () => proposals.lookedAgain(this.set),
      heard: async (event) => {
        if (event instanceof ReplayRejudgingRequested) {
          await rejudging.requested(event);
        }
        if (event instanceof ChangeJudged) {
          await verdicts.changeJudged(
            event.attempt,
            event.runId,
            event.verdict,
          );
        }
        if (event instanceof ChangeJudgingFailed) {
          await verdicts.changeJudgingFailed(
            event.attempt,
            event.runId,
            event.failure.code,
          );
        }
      },
      spent: (round, amount) =>
        spending.spent({
          workspaceId: STATION.workspaceId.value,
          ...changeSessionOf(round, A_TEAM_JUDGE, A_JUDGE_PROFILE),
          amount,
          currency: this.policy.currency,
        }),
    };
  }
}
