import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { PairJudgePort } from '@replays/application/ports/pair-judge.port';
import type { SettledSession } from '@replays/application/ports/session-outcomes';
import type { JudgingsNeeded } from '@replays/application/services/judgings-needed.service';
import type { SideBySideJudging } from '@replays/domain/aggregates/side-by-side-judging.aggregate';
import { SideBySideJudgingVersionConflictError } from '@replays/domain/exceptions/side-by-side-judging-version-conflict.error';
import type { JudgeRefusalRepository } from '@replays/domain/repositories/judge-refusal.repository';
import type { SideBySideJudgingRepository } from '@replays/domain/repositories/side-by-side-judging.repository';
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

interface PairKey {
  readonly runId: RunId;
  readonly otherRunId: RunId;
}

const MAX_JUDGED_AT_ONCE = 4;

export class WorkSideBySideJudgings implements PendingJobsPort {
  readonly name = 'Judging changes side by side';

  readonly #loop: JobLoop<SideBySideJudging, PairKey>;

  constructor(
    private readonly judgings: SideBySideJudgingRepository,
    private readonly judge: PairJudgePort,
    private readonly needs: Pick<JudgingsNeeded, 'comparisonNeeded'>,
    private readonly judges: JudgesPort,
    private readonly refusals: Pick<JudgeRefusalRepository, 'record'>,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    logger: LoggerPort,
    reports: ErrorReportsPort,
    telemetry: TelemetryPort,
  ) {
    this.#loop = new JobLoop<SideBySideJudging, PairKey>(
      {
        name: this.name,
        batchSize: MAX_JUDGED_AT_ONCE,
        due: (now) => this.judgings.nextDueJob(now),
        find: (key) => this.judgings.of(key.runId, key.otherRunId),
        save: (judging) => this.judgings.save(judging),
        keyOf: (judging) => ({
          runId: judging.runId,
          otherRunId: judging.otherRunId,
        }),
        ids: (judging) => ({
          workspaceId: judging.workspaceId.value,
          teamId: judging.teamId.value,
          runId: judging.runId.value,
        }),
        about: (judging) => ({
          otherRunId: judging.otherRunId.value,
          attempts: judging.job?.attempts,
        }),
        process: (judging) => this.judged(judging),
        stale: (error) =>
          error instanceof SideBySideJudgingVersionConflictError,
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
      const judging = await this.judgings.of(round.runId, round.otherRunId);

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
        if (!(error instanceof SideBySideJudgingVersionConflictError)) {
          throw error;
        }
      }
    });
  }

  private async judged(judging: SideBySideJudging): Promise<SideBySideJudging> {
    const reading = await this.judges.of(judging.teamId);

    // Spotlight has no default judge: without one that can judge, the judging is held, never judged by another model.
    const usable = judgingWith(reading);

    if (!usable) {
      return judging.holdJob(this.clock.now());
    }

    // With one of its judges taken back no verdict can come, so it ends, though a runner may have the other, which ends its work. While runners have both, it goes on to its verdict.
    if (
      !(await this.needs.comparisonNeeded(judging.runId)) &&
      (await this.withdrawn(judging, usable.judge, usable.profile))
    ) {
      return judging.stoppedBeforeJudging(this.clock.now());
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
      reference: judging.reference,
      referenceStacks: judging.referenceStacks,
      criteria: judging.criteria,
      orders: judging.orders,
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

  // Of every round so far: a server that died after it asked for sessions left those behind.
  private async withdrawn(
    judging: SideBySideJudging,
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
