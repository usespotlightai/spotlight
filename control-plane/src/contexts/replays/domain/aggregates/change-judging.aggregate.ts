import { ChangeJudged } from '@replays/domain/events/change-judged.event';
import { ChangeJudgingFailed } from '@replays/domain/events/change-judging-failed.event';
import { InvalidJudgingError } from '@replays/domain/exceptions/invalid-judging.error';
import { CHANGE_JUDGING_LIFECYCLE } from '@replays/domain/lifecycles/change-judging.lifecycle';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import type { ChangeJudgment } from '@replays/domain/value-objects/change-judgment';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import type { JudgingAttempt } from '@replays/domain/value-objects/judging-attempt';
import { JudgingFailure } from '@replays/domain/value-objects/judging-failure.vo';
import {
  type JudgingStatus,
  judgingStatusOf,
} from '@replays/domain/value-objects/judging-status';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HasPendingJob } from '@shared-kernel/domain/has-pending-job';
import type { EventOf } from '@shared-kernel/domain/lifecycle';
import type { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface State {
  readonly runId: RunId;
  readonly attempt: JudgingAttempt;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly criteria: JudgeCriteria;
  readonly reference: RunId;
  readonly referenceStacks: readonly string[];
  readonly queuedAt: Date;
  readonly job: PendingJob | null;
  readonly judgedAt: Date | null;
  readonly failure: JudgingFailure | null;
  readonly version: number;
}

export class ChangeJudging
  extends EventRecorder
  implements HasPendingJob<ChangeJudging>
{
  private constructor(
    private readonly state: State,
    readonly isDeleted = false,
  ) {
    super();
  }

  static requested(input: {
    runId: RunId;
    workspaceId: WorkspaceId;
    teamId: TeamId;
    criteria: JudgeCriteria;
    reference: RunId;
    referenceStacks: readonly string[];
    now: Date;
  }): ChangeJudging {
    if (input.reference.equals(input.runId)) {
      throw new InvalidJudgingError('must compare a change with another run’s');
    }

    return new ChangeJudging({
      runId: input.runId,
      attempt: 1,
      workspaceId: input.workspaceId,
      teamId: input.teamId,
      criteria: input.criteria,
      reference: input.reference,
      referenceStacks: input.referenceStacks,
      queuedAt: input.now,
      job: PendingJob.fresh(),
      judgedAt: null,
      failure: null,
      version: 0,
    });
  }

  static rehydrate(state: State): ChangeJudging {
    const outcomes = [state.job, state.judgedAt, state.failure].filter(
      (each) => each !== null,
    );

    if (outcomes.length !== 1) {
      throw new InconsistentStateError(
        'change judging',
        'is either pending, judged or failed, and only one of these',
      );
    }

    return new ChangeJudging(state);
  }

  get runId(): RunId {
    return this.state.runId;
  }

  get attempt(): JudgingAttempt {
    return this.state.attempt;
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

  get queuedAt(): Date {
    return this.state.queuedAt;
  }

  get job(): PendingJob | null {
    return this.state.job;
  }

  get judgedAt(): Date | null {
    return this.state.judgedAt;
  }

  get failure(): JudgingFailure | null {
    return this.state.failure;
  }

  private get status(): JudgingStatus {
    return judgingStatusOf(this.state);
  }

  get version(): number {
    return this.state.version;
  }

  requeued(now: Date): ChangeJudging {
    const notJudgedOnce = (): InvalidJudgingError =>
      new InvalidJudgingError('can be requeued only for a change judged once');

    if (this.state.attempt !== 1) {
      throw notJudgedOnce();
    }
    CHANGE_JUDGING_LIFECYCLE.next('requeue', this.status, notJudgedOnce);

    return this.moved(
      'requeue',
      () =>
        new ChangeJudging({
          ...this.state,
          attempt: 2,
          queuedAt: now,
          job: PendingJob.fresh(),
          judgedAt: null,
          failure: null,
          version: 0,
        }),
    );
  }

  get guidanceRequested(): boolean {
    return this.state.attempt === 1;
  }

  get hasPendingJob(): boolean {
    return this.state.job !== null;
  }

  get jobExhausted(): boolean {
    return this.state.job?.exhausted ?? false;
  }

  leaseJob(now: Date): ChangeJudging {
    const job = this.state.job;

    if (!job) {
      throw new InvalidJudgingError('is already done');
    }
    if (!job.isDue(now) || job.exhausted) {
      throw new InvalidJudgingError('cannot be retried yet');
    }

    return this.with({ job: job.lease(now) });
  }

  scheduleRetry(now: Date): ChangeJudging {
    return this.failed(JudgingFailure.of('errored', now));
  }

  waitJob(now: Date): ChangeJudging {
    return this.job ? this.with({ job: this.job.wait(now) }) : this;
  }

  /** The round the leased job runs: which judging of the run, and which try of it. */
  get round(): ChangeJudgingRound {
    if (!this.state.job) {
      throw new InvalidJudgingError('has no round once it is done');
    }

    return this.roundOf(this.state.job.attempts);
  }

  /**
   * Makes the job due now when a session it waits on has settled. A waiting job handed its try back, so it waits
   * on the round of its next try; a job already due, or a session of any other round, is left as it is.
   */
  wake(round: ChangeJudgingRound, now: Date): ChangeJudging {
    const { job } = this.state;

    if (
      !job ||
      job.isDue(now) ||
      !round.equals(this.roundOf(job.attempts + 1))
    ) {
      return this;
    }

    const woken = job.wake(now);

    return woken === job ? this : this.with({ job: woken });
  }

  deadLetter(now: Date): ChangeJudging {
    return this.ended(JudgingFailure.of('interrupted', now));
  }

  failed(failure: JudgingFailure): ChangeJudging {
    const job = this.state.job;

    if (!job) {
      return this;
    }

    const next = failure.retry.nextAttemptAt(job.attempts, failure.at);

    return next
      ? this.with({ job: job.scheduleRetryAt(next) })
      : this.ended(failure);
  }

  recordJudgment(judgment: ChangeJudgment, now: Date): ChangeJudging {
    if (!CHANGE_JUDGING_LIFECYCLE.can('judge', this.status)) {
      return this;
    }

    if (!judgment.judged) {
      return this.failed(JudgingFailure.of(judgment.failure, now));
    }

    const { criteria } = this.state;
    const verdict = JudgeVerdict.of({
      reference: judgment.reference,
      claimResults: judgment.claimResults,
      claims: criteria.claims,
      passThreshold: criteria.passThreshold,
      model: judgment.model,
      reasons: judgment.reasons,
      guidance: this.guidanceRequested ? judgment.guidance : null,
    });
    const judged = this.moved('judge', () =>
      this.with({ job: null, judgedAt: now, failure: null }),
    );
    judged.record(
      new ChangeJudged(
        this.state.runId,
        this.state.attempt,
        this.state.workspaceId,
        verdict,
        now,
      ),
    );
    return judged;
  }

  private roundOf(attempt: number): ChangeJudgingRound {
    return ChangeJudgingRound.of({
      runId: this.state.runId,
      judging: this.state.attempt,
      attempt,
    });
  }

  private ended(failure: JudgingFailure): ChangeJudging {
    if (!CHANGE_JUDGING_LIFECYCLE.can('fail', this.status)) {
      return this;
    }

    const ended = this.moved('fail', () => this.with({ job: null, failure }));
    ended.record(
      new ChangeJudgingFailed(
        this.state.runId,
        this.state.attempt,
        this.state.workspaceId,
        failure,
      ),
    );
    return ended;
  }

  delete(): ChangeJudging {
    const deleted = new ChangeJudging(this.state, true);

    deleted.inheritEvents(this);

    return deleted;
  }

  private moved(
    event: EventOf<typeof CHANGE_JUDGING_LIFECYCLE>,
    build: () => ChangeJudging,
  ): ChangeJudging {
    const to = CHANGE_JUDGING_LIFECYCLE.next(event, this.status);
    const next = build();

    CHANGE_JUDGING_LIFECYCLE.arrived(event, to, next.status);

    return next;
  }

  private with(part: Partial<State>): ChangeJudging {
    const next = new ChangeJudging({ ...this.state, ...part }, this.isDeleted);

    next.inheritEvents(this);

    return next;
  }
}
