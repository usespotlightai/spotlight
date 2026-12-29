import { ChangeJudged } from '@replays/domain/events/change-judged.event';
import { ChangeJudgingFailed } from '@replays/domain/events/change-judging-failed.event';
import { InvalidJudgingError } from '@replays/domain/exceptions/invalid-judging.error';
import { CHANGE_JUDGING_LIFECYCLE } from '@replays/domain/lifecycles/change-judging.lifecycle';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import type { ChangeJudgment } from '@replays/domain/value-objects/change-judgment';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import {
  type ClaimAttempt,
  type JudgingAttempt,
  OWN_WORK_ATTEMPT,
  PROPOSAL_ATTEMPT,
  type ProposalAttempt,
  isProposalAttempt,
} from '@replays/domain/value-objects/judging-attempt';
import { JudgingFailure } from '@replays/domain/value-objects/judging-failure.vo';
import type { JudgingProgress } from '@replays/domain/value-objects/judging-status';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import type { HasPendingJob } from '@shared-kernel/domain/has-pending-job';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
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
  // The team judge whose sessions alone judge it; null until its first session when no reading named one.
  readonly judgedBy: string | null;
  readonly queuedAt: Date;
  readonly progress: JudgingProgress;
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
    // The judge its reading was started under; null when no reading names one.
    judgedBy: string | null;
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
      judgedBy: input.judgedBy,
      queuedAt: input.now,
      progress: { kind: 'pending', job: PendingJob.fresh() },
      version: 0,
    });
  }

  // One mark of a search's pattern claim on the run, judged against the same accepted change as the run itself.
  static claimMarking(input: {
    runId: RunId;
    attempt: ClaimAttempt;
    workspaceId: WorkspaceId;
    teamId: TeamId;
    claim: string;
    reference: RunId;
    referenceStacks: readonly string[];
    judgedBy: string | null;
    now: Date;
  }): ChangeJudging {
    const first = ChangeJudging.requested({
      ...input,
      criteria: JudgeCriteria.of({ claims: [input.claim] }),
    });

    return new ChangeJudging({ ...first.state, attempt: input.attempt });
  }

  // The claims a judge proposal would add or rewrite, marked on a replayed run against the same accepted change as the run itself.
  static proposalMarking(input: {
    runId: RunId;
    attempt?: ProposalAttempt;
    workspaceId: WorkspaceId;
    teamId: TeamId;
    claims: readonly string[];
    reference: RunId;
    referenceStacks: readonly string[];
    now: Date;
  }): ChangeJudging {
    const first = ChangeJudging.requested({
      ...input,
      criteria: JudgeCriteria.of({ claims: input.claims }),
      judgedBy: null,
    });

    return new ChangeJudging({
      ...first.state,
      attempt: input.attempt ?? PROPOSAL_ATTEMPT,
    });
  }

  // The work a first run people sent back submitted, judged by a calibration's judge against the change people accepted in the end (R11-P3-18).
  static ownWork(input: {
    runId: RunId;
    workspaceId: WorkspaceId;
    teamId: TeamId;
    criteria: JudgeCriteria;
    reference: RunId;
    referenceStacks: readonly string[];
    // The judge the calibration was started under.
    judgedBy: string;
    now: Date;
  }): ChangeJudging {
    const first = ChangeJudging.requested(input);

    return new ChangeJudging({ ...first.state, attempt: OWN_WORK_ATTEMPT });
  }

  /** The team judge whose sessions alone judge it, once one has; null until its first session when no reading named one. */
  get judgedBy(): string | null {
    return this.state.judgedBy;
  }

  /**
   * Asks the judge it is judged by, as the team's judge now is. Still unnamed, it takes that judge; named, a judging
   * whose judge changed ends, so no verdict of another judge counts for the reading it belongs to. A judge proposal's
   * mark goes on with the judge set now: ended, it would decline its proposal and let the next one ask for its own.
   */
  judgedOn(judge: string, now: Date): ChangeJudging {
    if (this.state.judgedBy === null || isProposalAttempt(this.state.attempt)) {
      return this.with({ judgedBy: judge });
    }

    return this.state.judgedBy === judge
      ? this
      : this.ended(JudgingFailure.of('judge-changed', now));
  }

  static rehydrate(state: State): ChangeJudging {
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

  // One stored before judgings named their judge takes its replay's, so no other judge answers for it.
  requeued(judgedBy: string, now: Date): ChangeJudging {
    const notJudgedOnce = (): InvalidJudgingError =>
      new InvalidJudgingError('can be requeued only for a change judged once');

    if (this.state.attempt !== 1) {
      throw notJudgedOnce();
    }

    return new ChangeJudging({
      ...this.state,
      attempt: 2,
      judgedBy: this.state.judgedBy ?? judgedBy,
      queuedAt: now,
      progress: {
        kind: CHANGE_JUDGING_LIFECYCLE.next(
          'requeue',
          this.state.progress.kind,
          notJudgedOnce,
        ),
        job: PendingJob.fresh(),
      },
      version: 0,
    });
  }

  get guidanceRequested(): boolean {
    return this.state.attempt === 1;
  }

  get hasPendingJob(): boolean {
    return this.job !== null;
  }

  get jobExhausted(): boolean {
    return this.job?.exhausted ?? false;
  }

  leaseJob(now: Date): ChangeJudging {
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

  scheduleRetry(now: Date): ChangeJudging {
    return this.failed(JudgingFailure.of('errored', now));
  }

  // Held while the team's judge cannot judge: no session is asked for, and the try it leased is handed back.
  holdJob(now: Date): ChangeJudging {
    const { progress } = this.state;

    return progress.kind === 'pending'
      ? this.with({ progress: { ...progress, job: progress.job.hold(now) } })
      : this;
  }

  /** Looks again now at a judging held for its team's judge, as that judge changed. */
  released(now: Date): ChangeJudging {
    const { progress } = this.state;

    if (progress.kind !== 'pending') {
      return this;
    }

    const job = progress.job.release(now);

    return job === progress.job
      ? this
      : this.with({ progress: { ...progress, job } });
  }

  waitJob(now: Date): ChangeJudging {
    const { progress } = this.state;

    return progress.kind === 'pending'
      ? this.with({ progress: { ...progress, job: progress.job.wait(now) } })
      : this;
  }

  /** The round the leased job runs: which judging of the run, and which try of it. */
  get round(): ChangeJudgingRound {
    const { job } = this;

    if (!job) {
      throw new InvalidJudgingError('has no round once it is done');
    }

    return this.roundOf(job.attempts);
  }

  // The rounds the judge may have been asked in, the one the leased job runs last.
  get roundsSoFar(): readonly ChangeJudgingRound[] {
    return Array.from({ length: this.round.attempt }, (_, at) =>
      this.roundOf(at + 1),
    );
  }

  /**
   * Makes the job due now when a session it waits on has settled. A waiting job handed its try back, so it waits
   * on the round of its next try; a job already due, or a session of any other round, is left as it is.
   */
  wake(round: ChangeJudgingRound, now: Date): ChangeJudging {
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

  // Its try already asked the judge for a session it waits on: that session may still finish.
  get awaitsSession(): boolean {
    return (this.job?.waitingSince ?? null) !== null;
  }

  /**
   * The round whose session it waits on; null when it asked for none, or holds. A waiting job handed its try back, so
   * it waits on the round of its next try, while a leased one works on the round it leased.
   */
  awaitedRound(now: Date): ChangeJudgingRound | null {
    const { job } = this;

    if (!job || !this.awaitsSession) {
      return null;
    }

    return this.roundOf(job.isWaiting(now) ? job.attempts + 1 : job.attempts);
  }

  // Stopped before a judge session began: its replay or that replay's search reached its ceiling (R11-P1-78), or nobody needs it since the search was stopped.
  stoppedBeforeJudging(now: Date): ChangeJudging {
    return this.ended(JudgingFailure.of('stopped-before-judging', now));
  }

  get endedUnasked(): boolean {
    return this.failure?.code === 'stopped-before-judging';
  }

  // Its replay resumed past the ceiling that stopped it before a session was asked for: it is judged after all.
  reopened(judgedBy: string, now: Date): ChangeJudging {
    const { progress } = this.state;

    if (!this.endedUnasked) {
      return this;
    }

    return this.with({
      judgedBy: this.state.judgedBy ?? judgedBy,
      queuedAt: now,
      progress: {
        kind: CHANGE_JUDGING_LIFECYCLE.next('reopen', progress.kind),
        job: PendingJob.fresh(),
      },
    });
  }

  deadLetter(now: Date): ChangeJudging {
    return this.ended(JudgingFailure.of('interrupted', now));
  }

  failed(failure: JudgingFailure): ChangeJudging {
    const { progress } = this.state;

    if (progress.kind !== 'pending') {
      return this;
    }

    const next = failure.retry.nextAttemptAt(progress.job.attempts, failure.at);

    return next
      ? this.with({
          progress: { ...progress, job: progress.job.scheduleRetryAt(next) },
        })
      : this.ended(failure);
  }

  recordJudgment(judgment: ChangeJudgment, now: Date): ChangeJudging {
    const { kind } = this.state.progress;

    if (!CHANGE_JUDGING_LIFECYCLE.can('judge', kind)) {
      return this;
    }

    if (!judgment.judged) {
      return this.failed(JudgingFailure.of(judgment.failure, now));
    }

    const { criteria } = this.state;
    const verdict = JudgeVerdict.of({
      reference: judgment.reference,
      claimResults: judgment.claimResults,
      inapplicable: judgment.inapplicable,
      claims: criteria.claims,
      passThreshold: criteria.passThreshold,
      mustHold: criteria.mustHold,
      model: judgment.model,
      reasons: judgment.reasons,
      guidance: this.guidanceRequested ? judgment.guidance : null,
      question: judgment.question,
    });
    const judged = this.with({
      progress: {
        kind: CHANGE_JUDGING_LIFECYCLE.next('judge', kind),
        judgedAt: now,
      },
    });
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
    const { kind } = this.state.progress;

    if (!CHANGE_JUDGING_LIFECYCLE.can('fail', kind)) {
      return this;
    }

    const ended = this.with({
      progress: { kind: CHANGE_JUDGING_LIFECYCLE.next('fail', kind), failure },
    });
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

  private with(part: Partial<State>): ChangeJudging {
    const next = new ChangeJudging({ ...this.state, ...part }, this.isDeleted);

    next.inheritEvents(this);

    return next;
  }
}
