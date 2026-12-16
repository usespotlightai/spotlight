import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { ChecksState } from '@replays/domain/value-objects/change-checks.vo';
import type { PairOutcome } from '@replays/domain/value-objects/entry-pairing.vo';
import type { EntryReason } from '@replays/domain/value-objects/entry-reason';
import type { HealthSampleGroup } from '@replays/domain/value-objects/health-sample-group.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { ReplayEnding } from '@replays/domain/value-objects/replay-ending';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { ReplayState } from '@replays/domain/value-objects/replay-state';
import type { ReplayStopCause } from '@replays/domain/value-objects/replay-stop-cause';
import type { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { runCostOf } from '@shared-kernel/domain/value-objects/model-usage.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

interface OutcomeMeasures {
  readonly steps: number | null;
  readonly errors: number | null;
  readonly ms: number | null;
  readonly harnessCost: Money | null;
  readonly meteredCalls: number;
  readonly meteredCost: Money | null;
  readonly tokens: number | null;
}

export const totalCostOf = (measures: OutcomeMeasures): Money | null => {
  const total = runCostOf(measures.harnessCost, {
    calls: measures.meteredCalls,
    cost: measures.meteredCost,
  });

  return total && Money.of(total.amount, total.currency);
};

export interface OutcomeVerdict {
  readonly value: number;
}

interface OutcomeChecks {
  readonly state: ChecksState;
  readonly pending: boolean;
}

interface OutcomeJudging {
  readonly pending: boolean;
}

export interface EntryOutcome {
  readonly position: number;
  readonly original: RunId;
  readonly taskId: TaskId;
  readonly repeat: number;
  readonly run: RunId | null;
  readonly hasEnded: boolean;
  readonly ending: ReplayEnding | null;
  readonly concluded: boolean;
  readonly succeeded: boolean | null;
  readonly reasons: readonly EntryReason[];
  readonly measures: OutcomeMeasures | null;
  readonly verdict: OutcomeVerdict | null;
  readonly pair: PairOutcome | null;
  readonly secondJudging: OutcomeJudging | null;
  readonly judgeAgreed: boolean | null;
  // Whether the judge failed the search's pattern claim in every mark; null when it was not asked, or the marks are due, failed or disagree.
  readonly claimShown: boolean | null;
  // A mark of the claim is still due.
  readonly claimMarking: boolean;
  readonly checks: OutcomeChecks | null;
  readonly recheck: OutcomeChecks | null;
  readonly checksFlipped: boolean | null;
  readonly spent: ModelSpent;
}

// The replay ended, by its ceiling or a stop, before it sent the task out: nothing about the config failed.
export const endedBeforeItRan = (entry: EntryOutcome): boolean =>
  entry.ending === 'not-run' && entry.run === null;

export interface ReplayOutcomeState {
  readonly id: ReplayId;
  readonly setId: ReplaySetId;
  readonly candidateId: CandidateId;
  readonly searchId: SearchId | null;
  readonly current: ReplayState;
  // Why Spotlight stopped it, when it did.
  readonly stoppedBecause?: ReplayStopCause | null;
  readonly startedAt: Date;
  readonly endedAt: Date | null;
  readonly repeats: number;
  readonly calibration: boolean;
  readonly servesAsBaseline: boolean;
  readonly healthSampleGroup: HealthSampleGroup | null;
  readonly sampledAt: Date;
  readonly rubricVersion: RubricVersion | null;
  readonly currency: string;
  readonly runSubset: readonly RunId[] | null;
  readonly referenceReplayId: ReplayId | null;
  readonly pairwiseReferenceId: ReplayId | null;
  readonly originals: readonly RunId[];
  readonly entries: readonly EntryOutcome[];
}

export interface OutcomeSpend {
  readonly spent: Money;
  readonly spentElsewhere: readonly Money[];
  readonly unpricedCalls: number;
}

export const spendOf = (spends: readonly ModelSpent[]): ModelSpent =>
  spends.reduce((total, each) => total.plus(each), ModelSpent.none());

export const spentIn = (spent: ModelSpent, currency: string): Money =>
  spent.spends.find((each) => each.currency === currency) ??
  Money.none(currency);

const spentElsewhereIn = (
  spent: ModelSpent,
  currency: string,
): readonly Money[] =>
  spent.spends
    .filter((each) => each.currency !== currency)
    .sort((one, other) => (one.currency < other.currency ? -1 : 1));

export class ReplayOutcome {
  private constructor(private readonly state: ReplayOutcomeState) {}

  static of(state: ReplayOutcomeState): ReplayOutcome {
    const strayEntry = state.entries.find(
      (each) =>
        !Number.isInteger(each.repeat) ||
        each.repeat < 1 ||
        each.repeat > state.repeats ||
        !state.originals.some((original) => original.equals(each.original)),
    );

    if (strayEntry) {
      throw new InconsistentStateError(
        'replay outcome',
        `holds entry ${strayEntry.position} outside its ${state.repeats} repeats of its original runs`,
      );
    }

    return new ReplayOutcome({
      ...state,
      runSubset: state.runSubset && [...state.runSubset],
      originals: [...state.originals],
      entries: [...state.entries],
    });
  }

  withoutUnrun(): ReplayOutcome {
    return ReplayOutcome.of({
      ...this.state,
      entries: this.state.entries.filter((each) => each.ending !== 'not-run'),
    });
  }
  get id(): ReplayId {
    return this.state.id;
  }

  get setId(): ReplaySetId {
    return this.state.setId;
  }

  get candidateId(): CandidateId {
    return this.state.candidateId;
  }

  get searchId(): SearchId | null {
    return this.state.searchId;
  }

  get current(): ReplayState {
    return this.state.current;
  }

  get stoppedBecause(): ReplayStopCause | null {
    return this.state.stoppedBecause ?? null;
  }

  get startedAt(): Date {
    return this.state.startedAt;
  }

  get endedAt(): Date | null {
    return this.state.endedAt;
  }

  get repeats(): number {
    return this.state.repeats;
  }

  get calibration(): boolean {
    return this.state.calibration;
  }

  get servesAsBaseline(): boolean {
    return this.state.servesAsBaseline;
  }

  get healthSampleGroup(): HealthSampleGroup | null {
    return this.state.healthSampleGroup;
  }

  get sampledAt(): Date {
    return this.state.sampledAt;
  }

  get rubricVersion(): RubricVersion | null {
    return this.state.rubricVersion;
  }

  get currency(): string {
    return this.state.currency;
  }

  get runSubset(): readonly RunId[] | null {
    return this.state.runSubset;
  }

  get referenceReplayId(): ReplayId | null {
    return this.state.referenceReplayId;
  }

  get pairwiseReferenceId(): ReplayId | null {
    return this.state.pairwiseReferenceId;
  }

  get originals(): readonly RunId[] {
    return this.state.originals;
  }

  get entries(): readonly EntryOutcome[] {
    return this.state.entries;
  }

  get spend(): OutcomeSpend {
    return this.spendIn(this.state.entries);
  }

  spendAmong(runSubset: readonly RunId[]): OutcomeSpend {
    return this.spendIn(
      this.state.entries.filter((each) =>
        runSubset.some((run) => run.equals(each.original)),
      ),
    );
  }

  get spent(): Money {
    return this.spend.spent;
  }

  private spendIn(entries: readonly EntryOutcome[]): OutcomeSpend {
    const spent = spendOf(entries.map((each) => each.spent));

    return {
      spent: spentIn(spent, this.state.currency),
      spentElsewhere: spentElsewhereIn(spent, this.state.currency),
      unpricedCalls: spent.unpriced,
    };
  }
}
