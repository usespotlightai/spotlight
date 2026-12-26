import { resultOf, type Scoring } from '@replays/domain/services/entry-result';
import { runAgainAfter } from '@replays/domain/services/failure-blame';
import type { JudgingNotAsked } from '@replays/domain/services/judging-request';
import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import {
  EntryJudging,
  type Unjudged,
} from '@replays/domain/value-objects/entry-judging.vo';
import type { EntryMeasures } from '@replays/domain/value-objects/entry-measures.vo';
import {
  EntryPairing,
  type PairVerdict,
  type Unpaired,
} from '@replays/domain/value-objects/entry-pairing.vo';
import type { EntryReason } from '@replays/domain/value-objects/entry-reason';
import type { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import {
  claimAttemptsOf,
  claimMarkOf,
  type ClaimMarks,
  FIRST_JUDGING,
  isClaimMarks,
  type JudgingAttempt,
  SECOND_JUDGING,
  TWO_CLAIM_MARKS,
} from '@replays/domain/value-objects/judging-attempt';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { ReplayEnding } from '@replays/domain/value-objects/replay-ending';
import { spendOf } from '@replays/domain/value-objects/replay-outcome.vo';
import type { RunEnd } from '@replays/domain/value-objects/run-end.vo';
import { SkippedHook } from '@replays/domain/value-objects/skipped-hook.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { UnreplayableReason } from '@replays/domain/value-objects/unreplayable-reason';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { itemAt } from '@shared-kernel/domain/item-at';
import {
  ALL_CLAIMS,
  claimsHold,
} from '@shared-kernel/domain/value-objects/claim-share';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const MAX_QUEUE_ATTEMPTS = 10;

// A pattern claim must hold; met where the judge found it does not apply to the task: the run did not make the mistake.
const claimMet = (verdict: JudgeVerdict): boolean =>
  verdict.claimResults.length > 0 &&
  claimsHold(
    {
      results: verdict.claimResults.slice(0, 1),
      inapplicable: verdict.inapplicable,
      mustHold: [0],
    },
    ALL_CLAIMS,
  );

const isConclusive = (checks: ChangeChecks | null): boolean =>
  checks?.conclusive === true;

// A run of the entry that ended for a reason outside the config, and what it spent; the entry ran its task again (R10-36).
export interface RetriedRun {
  readonly run: RunId;
  readonly spent: ModelSpent;
}

interface EntryState {
  readonly position: number;
  readonly original: RunId;
  readonly taskId: TaskId;
  readonly repeat: number;
  readonly run: RunId | null;
  readonly slot: number | null;
  readonly queued: boolean;
  readonly fingerprint: StationFingerprint | null;
  readonly queueAttempts: number;
  readonly unreplayableReason: UnreplayableReason | null;
  readonly notRun: boolean;
  readonly end: RunEnd | null;
  readonly measures: EntryMeasures | null;
  readonly checks: ChangeChecks | null;
  readonly judging: EntryJudging | null;
  readonly generationSpent: ModelSpent | null;
  readonly succeeded: boolean | null;
  readonly reasons: readonly EntryReason[];
  readonly secondJudging: EntryJudging | null;
  // The judge's marks of the pattern claim of the search the replay is part of, none outside one.
  readonly claimJudgings: readonly EntryJudging[];
  readonly recheck: ChangeChecks | null;
  readonly pairing: EntryPairing | null;
  readonly skippedHooks: readonly SkippedHook[];
  readonly skippedHooksAttempt: number;
  readonly retried: readonly RetriedRun[];
  // When a task waiting to run again may go out; none for a task that waits for nothing.
  readonly dueAt: Date | null;
}

const sameSpend = (one: ModelSpent | null, other: ModelSpent | null): boolean =>
  one === null ? other === null : other !== null && one.equals(other);

const sameReasons = (
  one: readonly EntryReason[],
  other: readonly EntryReason[],
): boolean => JSON.stringify(one) === JSON.stringify(other);

export class ReplayEntry {
  private constructor(private readonly state: EntryState) {}

  static waiting(input: {
    position: number;
    original: RunId;
    taskId: TaskId;
    repeat: number;
  }): ReplayEntry {
    return new ReplayEntry({
      ...input,
      run: null,
      slot: null,
      queued: false,
      fingerprint: null,
      queueAttempts: 0,
      unreplayableReason: null,
      notRun: false,
      end: null,
      measures: null,
      checks: null,
      judging: null,
      generationSpent: null,
      succeeded: null,
      reasons: [],
      secondJudging: null,
      claimJudgings: [],
      recheck: null,
      pairing: null,
      skippedHooks: [],
      skippedHooksAttempt: 0,
      retried: [],
      dueAt: null,
    });
  }

  static rehydrate(state: EntryState): ReplayEntry {
    if (
      !Number.isSafeInteger(state.skippedHooksAttempt) ||
      state.skippedHooksAttempt < 0 ||
      (state.skippedHooksAttempt === 0 && state.skippedHooks.length > 0)
    ) {
      throw new InconsistentStateError(
        'replay entry',
        'skipped hooks without saying on which attempt',
      );
    }
    if (state.run === null && (state.queued || state.end || state.measures)) {
      throw new InconsistentStateError(
        'replay entry',
        'ended or was queued without a run of its own',
      );
    }
    if (
      state.slot !== null &&
      (!Number.isInteger(state.slot) || state.slot < 0)
    ) {
      throw new InconsistentStateError(
        'replay entry',
        'holds a run slot that is not a pool position',
      );
    }
    if (state.unreplayableReason !== null && state.end !== null) {
      throw new InconsistentStateError(
        'replay entry',
        'both ran and could not be replayed',
      );
    }
    if (state.secondJudging !== null && !state.judging?.verdict) {
      throw new InconsistentStateError(
        'replay entry',
        'was judged a second time without a first verdict',
      );
    }
    if (
      (state.claimJudgings.length !== 0 &&
        !isClaimMarks(state.claimJudgings.length)) ||
      (state.claimJudgings.length > 0 && state.judging === null)
    ) {
      throw new InconsistentStateError(
        'replay entry',
        'marked a pattern claim other than once or twice, or without being judged',
      );
    }
    if (state.pairing !== null && state.run === null) {
      throw new InconsistentStateError(
        'replay entry',
        'was compared side by side without a run of its own',
      );
    }
    if (state.retried.some((each) => state.run?.equals(each.run))) {
      throw new InconsistentStateError(
        'replay entry',
        'ran again as a run it had already retried',
      );
    }
    if (state.dueAt !== null && state.run !== null) {
      throw new InconsistentStateError(
        'replay entry',
        'waits to run again while it has a run',
      );
    }
    if (state.recheck !== null && !isConclusive(state.checks)) {
      throw new InconsistentStateError(
        'replay entry',
        'was checked again without its first check passing or failing',
      );
    }

    const entry = new ReplayEntry(state);

    if (entry.occupiesARunner && state.slot === null) {
      throw new InconsistentStateError(
        'replay entry',
        'occupies a runner without a run slot',
      );
    }

    return entry;
  }

  get position(): number {
    return this.state.position;
  }

  get original(): RunId {
    return this.state.original;
  }

  get taskId(): TaskId {
    return this.state.taskId;
  }

  get repeat(): number {
    return this.state.repeat;
  }

  get run(): RunId | null {
    return this.state.run;
  }

  get slot(): number | null {
    return this.state.slot;
  }

  get queued(): boolean {
    return this.state.queued;
  }

  get fingerprint(): StationFingerprint | null {
    return this.state.fingerprint;
  }

  get queueAttempts(): number {
    return this.state.queueAttempts;
  }

  get unreplayableReason(): UnreplayableReason | null {
    return this.state.unreplayableReason;
  }

  get notRun(): boolean {
    return this.state.notRun;
  }

  get end(): RunEnd | null {
    return this.state.end;
  }

  get measures(): EntryMeasures | null {
    return this.state.measures;
  }

  get runSpent(): ModelSpent | null {
    return this.state.measures?.spent ?? null;
  }

  get checks(): ChangeChecks | null {
    return this.state.checks;
  }

  get judging(): EntryJudging | null {
    return this.state.judging;
  }

  get generationSpent(): ModelSpent | null {
    return this.state.generationSpent;
  }

  get totalCost(): Money | null {
    return this.state.measures?.totalCost ?? null;
  }

  get tokens(): number | null {
    const counted = this.state.measures?.countedTokens ?? [];

    return counted.length === 0
      ? null
      : counted.reduce((sum, each) => sum + each, 0);
  }

  get spent(): ModelSpent {
    return spendOf([
      this.ownSpent,
      ...this.state.retried.map((each) => each.spent),
    ]);
  }

  private get ownSpent(): ModelSpent {
    const runSpent = this.runSpent;

    return spendOf([
      ...(runSpent ? [runSpent] : []),
      ...(this.state.generationSpent ? [this.state.generationSpent] : []),
    ]);
  }

  get retried(): readonly RetriedRun[] {
    return this.state.retried;
  }

  get dueAt(): Date | null {
    return this.state.dueAt;
  }

  // A run that ended for its runner's usage limit, or for a credential the model provider rejected, tells nothing of the config, so its task runs again after a wait while tries are left (R10-36, R11-P3-14).
  get wantsAnotherRun(): boolean {
    const end = this.state.end;

    return (
      this.hasEnded &&
      this.state.run !== null &&
      end !== null &&
      !runAgainAfter(end).exhaustedAfter(this.state.retried.length + 1)
    );
  }

  anotherRun(): ReplayEntry {
    const { run, end } = this.state;

    if (!this.wantsAnotherRun || !run || !end) {
      return this;
    }

    const tries = this.state.retried.length + 1;

    return new ReplayEntry({
      ...ReplayEntry.waiting(this.state).state,
      retried: [...this.state.retried, { run, spent: this.ownSpent }],
      dueAt: runAgainAfter(end).nextAttemptAt(tries, end.at),
    });
  }

  isDueBy(now: Date): boolean {
    return (
      this.isWaiting &&
      (this.state.dueAt === null || this.state.dueAt.getTime() <= now.getTime())
    );
  }

  get skippedHooks(): readonly SkippedHook[] {
    return this.state.skippedHooks;
  }

  get skippedHooksAttempt(): number {
    return this.state.skippedHooksAttempt;
  }

  get pairing(): EntryPairing | null {
    return this.state.pairing;
  }

  get changed(): boolean {
    const changedLines = this.state.measures?.changedLines ?? null;

    return (
      this.state.end?.ending === 'completed' &&
      changedLines !== null &&
      changedLines > 0
    );
  }

  pairableFor(scoring: Scoring): boolean {
    return (
      this.state.run !== null && this.changed && this.concludedFor(scoring)
    );
  }

  wantsPairing(scoring: Scoring): boolean {
    return this.state.pairing === null && this.pairableFor(scoring);
  }

  pairingRequested(other: RunId): ReplayEntry {
    return this.state.pairing === null
      ? this.with({ pairing: EntryPairing.requested(other) })
      : this;
  }

  pairingLeft(other: RunId, why: Unpaired): ReplayEntry {
    return this.state.pairing === null
      ? this.with({ pairing: EntryPairing.requested(other).failed(why) })
      : this;
  }

  paired(other: RunId, verdict: PairVerdict): ReplayEntry {
    const pairing = this.state.pairing;

    return pairing?.pending && pairing.isAgainst(other)
      ? this.with({ pairing: pairing.judged(verdict) })
      : this;
  }

  pairingFailed(other: RunId, why: Unpaired): ReplayEntry {
    const pairing = this.state.pairing;

    return pairing?.pending && pairing.isAgainst(other)
      ? this.with({ pairing: pairing.failed(why) })
      : this;
  }

  get secondJudging(): EntryJudging | null {
    return this.state.secondJudging;
  }

  get recheck(): ChangeChecks | null {
    return this.state.recheck;
  }

  get claimJudgings(): readonly EntryJudging[] {
    return this.state.claimJudgings;
  }

  // Whether the run shows the search's pattern: the judge failed the claim in its mark, or in both of a search's that asked two. Null when no mark was asked, one is still due or failed, or two marks disagree.
  get claimShown(): boolean | null {
    const marks = this.state.claimJudgings.map((each) => each.verdict);

    if (marks.length === 0 || marks.some((each) => each === null)) {
      return null;
    }

    const met = marks.map((each) => each !== null && claimMet(each));

    if (met.every(Boolean)) {
      return false;
    }

    return met.some(Boolean) ? null : true;
  }

  get claimMarking(): boolean {
    return this.state.claimJudgings.some((each) => each.pending);
  }

  // The judgings of its run that the judge has yet to answer.
  get awaitedJudgings(): readonly JudgingAttempt[] {
    return [
      ...(this.state.judging?.pending ? [FIRST_JUDGING] : []),
      ...(this.state.secondJudging?.pending ? [SECOND_JUDGING] : []),
      ...claimAttemptsOf(TWO_CLAIM_MARKS).filter(
        (each) =>
          itemAt(this.state.claimJudgings, claimMarkOf(each))?.pending === true,
      ),
    ];
  }

  claimJudgingRequested(marks: ClaimMarks): ReplayEntry {
    return this.state.claimJudgings.length > 0 || this.state.judging === null
      ? this
      : this.with({
          claimJudgings: Array.from({ length: marks }, () =>
            EntryJudging.requested(),
          ),
        });
  }

  // The mark-th mark of the pattern claim, from 0.
  claimMarked(mark: number, verdict: JudgeVerdict): ReplayEntry {
    return this.claimMarkSettled(mark, EntryJudging.judged(verdict));
  }

  claimMarkFailed(mark: number, why: Unjudged): ReplayEntry {
    return this.claimMarkSettled(mark, EntryJudging.failed(why));
  }

  private claimMarkSettled(mark: number, settled: EntryJudging): ReplayEntry {
    return itemAt(this.state.claimJudgings, mark)?.pending === true
      ? this.with({
          claimJudgings: this.state.claimJudgings.map((each, at) =>
            at === mark ? settled : each,
          ),
        })
      : this;
  }

  get judgeAgreed(): boolean | null {
    const first = this.state.judging?.verdict;
    const second = this.state.secondJudging?.verdict;

    return first && second ? first.passes === second.passes : null;
  }

  get checksFlipped(): boolean | null {
    const recheck = this.state.recheck;

    return isConclusive(this.state.checks) && isConclusive(recheck)
      ? this.state.checks?.state !== recheck?.state
      : null;
  }

  get wantsRejudging(): boolean {
    return this.state.secondJudging === null && !!this.state.judging?.verdict;
  }

  get wantsRecheck(): boolean {
    return this.state.recheck === null && isConclusive(this.state.checks);
  }

  rejudgingRequested(): ReplayEntry {
    return this.wantsRejudging
      ? this.with({ secondJudging: EntryJudging.requested() })
      : this;
  }

  recheckRequested(): ReplayEntry {
    return this.wantsRecheck
      ? this.with({ recheck: ChangeChecks.checking() })
      : this;
  }

  rejudged(verdict: JudgeVerdict): ReplayEntry {
    return this.state.secondJudging?.pending
      ? this.with({ secondJudging: EntryJudging.judged(verdict) })
      : this;
  }

  rejudgingFailed(why: Unjudged): ReplayEntry {
    return this.state.secondJudging?.pending
      ? this.with({ secondJudging: EntryJudging.failed(why) })
      : this;
  }

  rechecked(checks: ChangeChecks): ReplayEntry {
    return this.state.recheck?.pending && !checks.equals(this.state.recheck)
      ? this.with({ recheck: checks })
      : this;
  }

  get verdict(): JudgeVerdict | null {
    return this.state.judging?.verdict ?? null;
  }

  get succeeded(): boolean | null {
    return this.state.succeeded;
  }

  get reasons(): readonly EntryReason[] {
    return this.state.reasons;
  }

  // A run whose pattern claim is still being marked has not concluded: the search reads it only once it has.
  concludedFor(scoring: Scoring): boolean {
    return resultOf(this.state, scoring).concluded && !this.claimMarking;
  }

  get wantsJudging(): boolean {
    return (
      this.state.judging === null &&
      this.state.unreplayableReason === null &&
      this.state.end?.ending === 'completed' &&
      (this.state.checks?.generated ?? false)
    );
  }

  // What generating its change cost counts whenever it is read; replayEnded says whether its replay has ended.
  reviewed(
    read: ChangeChecks,
    generation: ModelSpent | null,
    replayEnded: boolean,
  ): ReplayEntry {
    if (this.state.run === null) {
      return this;
    }

    const checks = this.latestChecks(read, replayEnded);

    return checks === this.state.checks &&
      sameSpend(this.state.generationSpent, generation)
      ? this
      : this.with({ checks, generationSpent: generation });
  }

  // Once its checks run again to compare the two, the first ones stay as they were. Once the replay ended, a read that finds the checks still running does not undo one that found them ended.
  private latestChecks(
    read: ChangeChecks,
    replayEnded: boolean,
  ): ChangeChecks | null {
    const known = this.state.checks;
    const kept =
      known !== null &&
      (known.equals(read) ||
        this.state.recheck !== null ||
        (replayEnded && read.pending && !known.pending));

    return kept ? known : read;
  }

  judgingRequested(): ReplayEntry {
    return this.state.judging
      ? this
      : this.with({ judging: EntryJudging.requested() });
  }

  judged(verdict: JudgeVerdict): ReplayEntry {
    return this.state.judging?.verdict || this.state.run === null
      ? this
      : this.with({ judging: EntryJudging.judged(verdict) });
  }

  // Its pattern claim's marks have sessions of their own: they count, and one still due is waited for.
  judgingFailed(why: Unjudged): ReplayEntry {
    return (this.state.judging && !this.state.judging.pending) ||
      this.state.run === null
      ? this
      : this.with({ judging: EntryJudging.failed(why) });
  }

  // No session was asked for, neither to judge the run nor to mark its pattern claim, so no mark will come either.
  judgingNotAsked(why: JudgingNotAsked): ReplayEntry {
    const failed = this.judgingFailed(why);

    return failed === this
      ? this
      : failed.with({
          claimJudgings: this.state.claimJudgings.map((each) =>
            each.pending ? EntryJudging.failed(why) : each,
          ),
        });
  }

  scored(scoring: Scoring): ReplayEntry {
    const { succeeded, reasons } = resultOf(this.state, scoring);

    return succeeded === this.state.succeeded &&
      sameReasons(reasons, this.state.reasons)
      ? this
      : this.with({ succeeded, reasons });
  }

  get isWaiting(): boolean {
    return (
      this.state.run === null &&
      this.state.unreplayableReason === null &&
      !this.state.notRun
    );
  }

  get hasEnded(): boolean {
    if (this.state.unreplayableReason !== null || this.state.notRun) {
      return true;
    }

    return this.state.end !== null && this.state.measures !== null;
  }

  get occupiesARunner(): boolean {
    return this.state.run !== null && !this.hasEnded;
  }

  get holdsARunner(): boolean {
    return this.occupiesARunner && this.state.end === null;
  }

  get isUnconfirmed(): boolean {
    return this.occupiesARunner && !this.state.queued;
  }

  get ending(): ReplayEnding | null {
    if (this.state.unreplayableReason !== null) {
      return 'unreplayable';
    }
    if (this.state.notRun) {
      return 'not-run';
    }
    return this.hasEnded ? (this.state.end?.ending ?? null) : null;
  }

  ranAs(run: RunId): boolean {
    return this.state.run?.equals(run) ?? false;
  }

  reserved(run: RunId, slot: number): ReplayEntry {
    if (!this.isWaiting) {
      throw new InconsistentStateError(
        'replay entry',
        'got a run while it already had one or a result',
      );
    }

    return this.with({ run, slot, dueAt: null });
  }

  confirmed(fingerprint: StationFingerprint | null): ReplayEntry {
    return this.state.queued ? this : this.with({ queued: true, fingerprint });
  }

  queueFailed(): ReplayEntry {
    if (this.state.queued || !this.occupiesARunner) {
      return this;
    }

    return this.with({ queueAttempts: this.state.queueAttempts + 1 });
  }

  get isExhausted(): boolean {
    return (
      this.occupiesARunner &&
      !this.state.queued &&
      this.state.queueAttempts >= MAX_QUEUE_ATTEMPTS
    );
  }

  exhaust(): ReplayEntry {
    return this.isExhausted ? this.unreplayable('dispatch-failed') : this;
  }

  cancelled(): ReplayEntry {
    return this.state.run !== null && !this.state.queued && !this.hasEnded
      ? this.with({ notRun: true })
      : this;
  }

  unreplayable(reason: UnreplayableReason): ReplayEntry {
    return this.state.end || this.state.unreplayableReason !== null
      ? this
      : this.with({ unreplayableReason: reason, queued: false });
  }

  skipped(): ReplayEntry {
    return this.isWaiting ? this.with({ notRun: true }) : this;
  }

  // A run its replay's ceiling skipped or cancelled before a runner took it runs again once the replay resumes.
  get runsOnResume(): boolean {
    const { unreplayableReason, notRun, end } = this.state;

    return (
      unreplayableReason === null &&
      (notRun || end?.result === 'cancelled' || this.isWaiting)
    );
  }

  // A run its replay's ceiling left unjudged is judged once the replay resumes, so the run is not paid for twice.
  get judgedOnResume(): boolean {
    return (
      this.hasEnded &&
      this.state.end?.ending === 'completed' &&
      this.state.judging?.unjudged === 'stopped-before-judging'
    );
  }

  // As a resumed replay takes the entry back: what a run it cancelled spent stays with the entry.
  resumed(): ReplayEntry {
    const { run } = this.state;

    if (this.judgedOnResume) {
      return this.with({ judging: EntryJudging.requested() });
    }
    if (!this.runsOnResume || this.isWaiting) {
      return this;
    }

    return new ReplayEntry({
      ...ReplayEntry.waiting(this.state).state,
      retried: run
        ? [...this.state.retried, { run, spent: this.ownSpent }]
        : this.state.retried,
    });
  }

  ended(end: RunEnd): ReplayEntry {
    return this.state.end || this.state.unreplayableReason !== null
      ? this
      : this.with({ end, queued: true });
  }

  hooksSkipped(attempt: number, skipped: readonly SkippedHook[]): ReplayEntry {
    const { skippedHooksAttempt, skippedHooks } = this.state;

    if (attempt < skippedHooksAttempt) {
      return this;
    }

    const distinct = SkippedHook.distinct(skipped);
    const same =
      attempt === skippedHooksAttempt &&
      distinct.length === skippedHooks.length &&
      distinct.every((each, at) => each.equals(skippedHooks[at]));

    return same
      ? this
      : this.with({ skippedHooks: distinct, skippedHooksAttempt: attempt });
  }

  measured(measures: EntryMeasures): ReplayEntry {
    return this.state.measures ? this : this.with({ measures, queued: true });
  }

  private with(part: Partial<EntryState>): ReplayEntry {
    return new ReplayEntry({ ...this.state, ...part });
  }

  equals(other: ReplayEntry): boolean {
    return (
      this.state.position === other.state.position &&
      this.state.original.equals(other.state.original)
    );
  }
}
