import type { ChangeJudgePort } from '@replays/application/ports/change-judge.port';
import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { SettledSession } from '@replays/application/ports/session-outcomes';
import type { JudgedCeilings } from '@replays/application/services/judged-ceilings.service';
import type { JudgingsNeeded } from '@replays/application/services/judgings-needed.service';
import type { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import { ChangeJudgingVersionConflictError } from '@replays/domain/exceptions/change-judging-version-conflict.error';
import type { ChangeJudgingRepository } from '@replays/domain/repositories/change-judging.repository';
import type { JudgeRefusalRepository } from '@replays/domain/repositories/judge-refusal.repository';
import type { JudgingAttempt } from '@replays/domain/value-objects/judging-attempt';
import {
  type JudgeProfile,
  judgeStampOf,
  judgingWith,
  type TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { JobLoop } from '@shared-kernel/application/services/job-loop';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

interface JudgingKey {
  readonly runId: RunId;
  readonly attempt: JudgingAttempt;
}

const MAX_JUDGED_AT_ONCE = 4;

export class WorkChangeJudgings implements PendingJobsPort {
  readonly name = 'Judging changes';

  readonly #loop: JobLoop<ChangeJudging, JudgingKey>;

  constructor(
    private readonly judgings: ChangeJudgingRepository,
    private readonly judge: ChangeJudgePort,
    private readonly ceilings: Pick<JudgedCeilings, 'judgingAtCeiling'>,
    private readonly needs: Pick<JudgingsNeeded, 'needed'>,
    private readonly judges: JudgesPort,
    private readonly refusals: Pick<JudgeRefusalRepository, 'record'>,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    logger: LoggerPort,
    reports: ErrorReportsPort,
    telemetry: TelemetryPort,
  ) {
    this.#loop = new JobLoop<ChangeJudging, JudgingKey>(
      {
        name: this.name,
        batchSize: MAX_JUDGED_AT_ONCE,
        due: (now) => this.judgings.nextDueJob(now),
        find: (key) => this.judgings.of(key.runId, key.attempt),
        save: (judging) => this.judgings.save(judging),
        keyOf: (judging) => ({
          runId: judging.runId,
          attempt: judging.attempt,
        }),
        ids: (judging) => ({
          workspaceId: judging.workspaceId.value,
          teamId: judging.teamId.value,
          runId: judging.runId.value,
        }),
        about: (judging) => ({
          attempt: judging.attempt,
          attempts: judging.job?.attempts,
        }),
        process: (judging) => this.judged(judging),
        stale: (error) => error instanceof ChangeJudgingVersionConflictError,
      },
      transaction,
      clock,
      logger,
      reports,
      telemetry,
    );
  }

  processDue(): Promise<void> {
    return this.#loop.processDue();
  }

  idle(): Promise<void> {
    return this.#loop.idle();
  }

  /** Makes the judging that waits on a settled session due now; a judging that moved on meanwhile is left alone. */
  async sessionSettled(session: SettledSession): Promise<void> {
    const round = this.judge.roundOf(session);

    if (!round) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const judging = await this.judgings.of(round.runId, round.judging);

      if (!judging || judging.workspaceId.value !== session.workspaceId) {
        return;
      }

      const woken = judging.wake(round, this.clock.now());

      if (woken === judging) {
        return;
      }

      try {
        await this.judgings.save(woken);
      } catch (error) {
        if (!(error instanceof ChangeJudgingVersionConflictError)) {
          throw error;
        }
      }
    });
  }

  private async judged(judging: ChangeJudging): Promise<ChangeJudging> {
    // Spotlight has no default judge: without one that can judge, the judging is held, never judged by another model.
    const usable = judgingWith(await this.judges.of(judging.teamId));
    const unneeded =
      usable !== null &&
      !(await this.needs.needed(judging.runId, judging.attempt));

    if (
      unneeded &&
      (await this.withdrawn(judging, usable.judge, usable.profile))
    ) {
      return judging.stoppedBeforeJudging(this.clock.now());
    }

    // A session already asked for may finish, and one not taken back was asked for; none is asked for a replay or search at its ceiling (R11-P1-78), and a paused calibration's waits for it to resume.
    const atCeiling =
      judging.awaitsSession || unneeded
        ? 'judges'
        : await this.ceilings.judgingAtCeiling(judging.runId, judging.attempt);

    if (atCeiling === 'stops') {
      return judging.stoppedBeforeJudging(this.clock.now());
    }
    if (atCeiling === 'holds') {
      return judging.holdJob(this.clock.now());
    }

    if (!usable) {
      return judging.holdJob(this.clock.now());
    }

    // Only its own judge's verdict counts: one whose team judge changed since it was asked ends, never judged by another.
    const stamped = judging.judgedOn(usable.judge.identity, this.clock.now());

    if (stamped.failure !== null) {
      return stamped;
    }

    const judgment = await this.judge.judge({
      workspaceId: judging.workspaceId.value,
      judge: usable.judge,
      judgeProfile: usable.profile,
      round: judging.round,
      criteria: judging.criteria,
      reference: judging.reference,
      referenceStacks: judging.referenceStacks,
      guidanceRequested: judging.guidanceRequested,
    });

    if ('status' in judgment && judgment.status === 'refused') {
      // Runs refuse the judge's run as it is set, so judging is held, and said to be, until the judge or its profile changes.
      await this.refusals.record({
        teamId: judging.teamId,
        stamp: judgeStampOf(usable.judge, usable.profile),
        at: this.clock.now(),
      });

      return stamped.holdJob(this.clock.now());
    }

    return 'status' in judgment
      ? stamped.waitJob(this.clock.now())
      : stamped.recordJudgment(judgment, this.clock.now());
  }

  // Of every round so far: a server that died after it asked for a session left that one behind.
  private async withdrawn(
    judging: ChangeJudging,
    judge: TeamJudge,
    judgeProfile: JudgeProfile,
  ): Promise<boolean> {
    let withdrawn = true;

    for (const round of judging.roundsSoFar) {
      withdrawn = await this.judge.withdraw({
        workspaceId: judging.workspaceId.value,
        judge,
        judgeProfile,
        round,
      });
    }

    return withdrawn;
  }
}
