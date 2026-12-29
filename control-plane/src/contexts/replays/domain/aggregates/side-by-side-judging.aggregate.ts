import { SideBySideJudged } from '@replays/domain/events/side-by-side-judged.event';
import { SideBySideJudgingFailed } from '@replays/domain/events/side-by-side-judging-failed.event';
import { InvalidJudgingError } from '@replays/domain/exceptions/invalid-judging.error';
import { SIDE_BY_SIDE_JUDGING_LIFECYCLE } from '@replays/domain/lifecycles/side-by-side-judging.lifecycle';
import { PairVerdict } from '@replays/domain/value-objects/entry-pairing.vo';
import { JudgingFailure } from '@replays/domain/value-objects/judging-failure.vo';
import type { JudgingProgress } from '@replays/domain/value-objects/judging-status';
import type { PairJudgment } from '@replays/domain/value-objects/pair-judgment';
import {
  oppositeOf,
  type PairOrder,
  pairOrderOf,
} from '@replays/domain/value-objects/pair-order';
import { SideBySideJudgingRound } from '@replays/domain/value-objects/side-by-side-judging-round.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HasPendingJob } from '@shared-kernel/domain/has-pending-job';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const ATTEMPTS = 2;

interface State {
  readonly runId: RunId;
  readonly otherRunId: RunId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly criteria: JudgeCriteria;
  readonly reference: RunId;
  readonly referenceStacks: readonly string[];
  // The team judge whose sessions alone judge it; null until its first session when no reading named one.
  readonly judgedBy: string | null;
  readonly order: PairOrder;
  readonly queuedAt: Date;
  readonly progress: JudgingProgress;
  readonly version: number;
}

export class SideBySideJudging
  extends EventRecorder
  implements HasPendingJob<SideBySideJudging>
{
  private constructor(
    private readonly state: State,
    readonly isDeleted = false,
  ) {
    super();
  }

  static requested(input: {
    runId: RunId;
    otherRunId: RunId;
    workspaceId: WorkspaceId;
    teamId: TeamId;
    criteria: JudgeCriteria;
    reference: RunId;
    referenceStacks: readonly string[];
    // The judge its reading was started under; null when no reading names one.
    judgedBy: string | null;
    now: Date;
  }): SideBySideJudging {
    if (
      input.runId.equals(input.otherRunId) ||
      input.reference.equals(input.runId) ||
      input.reference.equals(input.otherRunId)
    ) {
      throw new InvalidJudgingError(
        'must compare two different runs against an accepted third',
      );
    }

    return new SideBySideJudging({
      runId: input.runId,
      otherRunId: input.otherRunId,
      workspaceId: input.workspaceId,
      teamId: input.teamId,
      criteria: input.criteria,
      reference: input.reference,
      referenceStacks: input.referenceStacks,
      judgedBy: input.judgedBy,
      order: pairOrderOf(input.runId, input.otherRunId),
      queuedAt: input.now,
      progress: { kind: 'pending', job: PendingJob.fresh() },
      version: 0,
    });
  }

  /** The team judge whose sessions alone judge it, once one has; null until its first session when no reading named one. */
  get judgedBy(): string | null {
    return this.state.judgedBy;
  }

  /**
   * Asks the judge it is judged by, as the team's judge now is. Still unnamed, it takes that judge; named, a judging
   * whose judge changed ends, so no verdict of another judge counts for the reading it belongs to.
   */
  judgedOn(judge: string, now: Date): SideBySideJudging {
    if (this.state.judgedBy === null) {
      return this.with({ judgedBy: judge });
    }

    return this.state.judgedBy === judge
      ? this
      : this.ended(JudgingFailure.of('judge-changed', now));
  }

  static rehydrate(state: State): SideBySideJudging {
    if (state.order !== pairOrderOf(state.runId, state.otherRunId)) {
      throw new InconsistentStateError(
        'side-by-side judging',
        'shows its two changes in the order drawn from their runs',
      );
    }

    return new SideBySideJudging(state);
  }

  get runId(): RunId {
    return this.state.runId;
  }

  get otherRunId(): RunId {
    return this.state.otherRunId;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get teamId(): TeamId {
    return this.state.teamId;
  }

  get criteria(): JudgeCriteria {
    return this.state.criteria;
  }

  get reference(): RunId {
    return this.state.reference;
  }

  get referenceStacks(): readonly string[] {
    return this.state.referenceStacks;
  }

  get order(): PairOrder {
    return this.state.order;
  }

  get queuedAt(): Date {
    return this.state.queuedAt;
  }

  get progress(): JudgingProgress {
    return this.state.progress;
  }

  get job(): PendingJob | null {
    const { progress } = this.state;

    return progress.kind === 'pending' ? progress.job : null;
  }

  get judgedAt(): Date | null {
    const { progress } = this.state;

    return progress.kind === 'judged' ? progress.judgedAt : null;
  }

  get failure(): JudgingFailure | null {
    const { progress } = this.state;

    return progress.kind === 'failed' ? progress.failure : null;
  }

  get version(): number {
    return this.state.version;
  }

  get hasPendingJob(): boolean {
    return this.job !== null;
  }

  get jobExhausted(): boolean {
    return this.job?.exhausted ?? false;
  }

  get orders(): readonly PairOrder[] {
    return [this.state.order, oppositeOf(this.state.order)];
  }

  leaseJob(now: Date): SideBySideJudging {
    const { progress } = this.state;

    if (progress.kind !== 'pending') {
      throw new InvalidJudgingError('is already done');
    }
    if (!progress.job.isDue(now) || progress.job.exhausted) {
      throw new InvalidJudgingError('cannot be retried yet');
    }

    return this.with({
      progress: { ...progress, job: progress.job.lease(now) },
    });
  }

  scheduleRetry(now: Date): SideBySideJudging {
    return this.failed(JudgingFailure.of('errored', now));
  }

  // Held while the team's judge cannot judge: no session is asked for, and the try it leased is handed back.
  holdJob(now: Date): SideBySideJudging {
    const { progress } = this.state;

    return progress.kind === 'pending'
      ? this.with({ progress: { ...progress, job: progress.job.hold(now) } })
      : this;
  }

  /** Looks again now at a judging held for its team's judge, as that judge changed. */
  released(now: Date): SideBySideJudging {
    const { progress } = this.state;

    if (progress.kind !== 'pending') {
      return this;
    }

    const job = progress.job.release(now);

    return job === progress.job
      ? this
      : this.with({ progress: { ...progress, job } });
  }

  waitJob(now: Date): SideBySideJudging {
    const { progress } = this.state;

    return progress.kind === 'pending'
      ? this.with({ progress: { ...progress, job: progress.job.wait(now) } })
      : this;
  }

  /** The round the leased job runs. */
  get round(): SideBySideJudgingRound {
    const { job } = this;

    if (!job) {
      throw new InvalidJudgingError('has no round once it is done');
    }

    return this.roundOf(job.attempts);
  }

  // The rounds its judges may have been asked in, the one the leased job runs last.
  get roundsSoFar(): readonly SideBySideJudgingRound[] {
    return Array.from({ length: this.round.attempt }, (_, at) =>
      this.roundOf(at + 1),
    );
  }

  /**
   * The round whose sessions it waits on; null when it asked for none, or holds. A waiting job handed its try back, so
   * it waits on the round of its next try, while a leased one works on the round it leased.
   */
  awaitedRound(now: Date): SideBySideJudgingRound | null {
    const { job } = this;

    if (!job?.waitingSince) {
      return null;
    }

    return this.roundOf(job.isWaiting(now) ? job.attempts + 1 : job.attempts);
  }

  // Nobody reads its verdict any more, and no judge is left to give one.
  stoppedBeforeJudging(now: Date): SideBySideJudging {
    return this.ended(JudgingFailure.of('stopped-before-judging', now));
  }

  /**
   * Makes the job due now when a session it waits on has settled. A waiting job handed its try back, so it waits
   * on the round of its next try; a job already due, or a session of any other round, is left as it is.
   */
  wake(round: SideBySideJudgingRound, now: Date): SideBySideJudging {
    const { progress } = this.state;

    if (
      progress.kind !== 'pending' ||
      progress.job.isDue(now) ||
      !round.equals(this.roundOf(progress.job.attempts + 1))
    ) {
      return this;
    }

    const woken = progress.job.wake(now);

    return woken === progress.job
      ? this
      : this.with({ progress: { ...progress, job: woken } });
  }

  deadLetter(now: Date): SideBySideJudging {
    return this.ended(JudgingFailure.of('interrupted', now));
  }

  failed(failure: JudgingFailure): SideBySideJudging {
    const { progress } = this.state;

    if (progress.kind !== 'pending') {
      return this;
    }

    const { job } = progress;
    const next =
      job.attempts < ATTEMPTS
        ? failure.retry.nextAttemptAt(job.attempts, failure.at)
        : null;

    return next
      ? this.with({ progress: { ...progress, job: job.scheduleRetryAt(next) } })
      : this.ended(failure);
  }

  recordJudgment(judgment: PairJudgment, now: Date): SideBySideJudging {
    const { kind } = this.state.progress;

    if (!SIDE_BY_SIDE_JUDGING_LIFECYCLE.can('judge', kind)) {
      return this;
    }

    if (!judgment.judged) {
      return this.failed(JudgingFailure.of(judgment.failure, now));
    }

    const first = itemAt(judgment.passes, 0);
    const second = itemAt(judgment.passes, 1);

    if (
      first === undefined ||
      second === undefined ||
      judgment.passes.length !== this.orders.length ||
      judgment.passes.some(
        (each, at) => each.ownShownFirst !== (this.orders[at] === 'run-first'),
      )
    ) {
      throw new InvalidJudgingError(
        'must judge its own two runs, once in each order',
      );
    }

    const verdict = PairVerdict.of({
      outcome: first.outcome === second.outcome ? first.outcome : 'tie',
      model: judgment.model,
      passes: judgment.passes,
    });
    const judged = this.with({
      progress: {
        kind: SIDE_BY_SIDE_JUDGING_LIFECYCLE.next('judge', kind),
        judgedAt: now,
      },
    });
    judged.record(
      new SideBySideJudged(
        this.state.runId,
        this.state.otherRunId,
        this.state.workspaceId,
        verdict,
        now,
      ),
    );
    return judged;
  }

  private roundOf(attempt: number): SideBySideJudgingRound {
    return SideBySideJudgingRound.of({
      runId: this.state.runId,
      otherRunId: this.state.otherRunId,
      attempt,
    });
  }

  private ended(failure: JudgingFailure): SideBySideJudging {
    const { kind } = this.state.progress;

    if (!SIDE_BY_SIDE_JUDGING_LIFECYCLE.can('fail', kind)) {
      return this;
    }

    const ended = this.with({
      progress: {
        kind: SIDE_BY_SIDE_JUDGING_LIFECYCLE.next('fail', kind),
        failure,
      },
    });
    ended.record(
      new SideBySideJudgingFailed(
        this.state.runId,
        this.state.otherRunId,
        this.state.workspaceId,
        failure,
      ),
    );
    return ended;
  }

  delete(): SideBySideJudging {
    const deleted = new SideBySideJudging(this.state, true);

    deleted.inheritEvents(this);

    return deleted;
  }

  private with(part: Partial<State>): SideBySideJudging {
    const next = new SideBySideJudging(
      { ...this.state, ...part },
      this.isDeleted,
    );

    next.inheritEvents(this);

    return next;
  }
}
