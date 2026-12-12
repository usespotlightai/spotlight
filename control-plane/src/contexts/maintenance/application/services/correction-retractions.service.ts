import type { ReviewDismissalsPort } from '@maintenance/application/ports/review-dismissals.port';
import type { RunSuccessPort } from '@maintenance/application/ports/run-success.port';
import type { StationCalibrationsPort } from '@maintenance/application/ports/station-calibrations.port';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { reviewKeyOf } from '@maintenance/domain/value-objects/correction-source';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A team takes a correction back as no fault of the agent's, or undoes that. It stops counting against its run at once; outside cause reading lets its live patterns go as soon as they may, as for any cause found later. Each is recorded with who and when.
export class CorrectionRetractions {
  constructor(
    private readonly corrections: CorrectionRepository,
    private readonly groupings: Pick<TaskGroupingRepository, 'ofTask' | 'save'>,
    private readonly dismissals: ReviewDismissalsPort,
    private readonly success: RunSuccessPort,
    private readonly calibrations: StationCalibrationsPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  // Its run moved to another side of the station's calibrations, which read it again from the verdicts they keep (R11-P3-26).
  calibrationsReread(stationId: StationId): Promise<void> {
    return this.calibrations.sidesChanged(stationId);
  }

  // By a team member, or by null when a person dismissed its review on GitHub.
  async retract(
    correction: Correction,
    by: UserId | null,
  ): Promise<Correction> {
    const retracted = correction.retractedBy(by, this.clock.now());

    if (retracted === correction) {
      return correction;
    }

    await this.transaction.inTransaction(async () => {
      await this.corrections.save(retracted);
      await this.corrections.causeKnown(retracted.id, 'retracted');
    });
    await this.judgedAgain(retracted);

    this.logger.info(
      {
        correctionId: retracted.id.value,
        taskId: retracted.taskId.value,
        by: by?.value ?? 'github-dismissal',
      },
      'Retracted a correction as no fault of the agent',
    );

    return retracted;
  }

  // Undone, it is grouped afresh, so it joins the patterns it belongs to again.
  async restore(correction: Correction, by: UserId): Promise<Correction> {
    const restored = correction.restoredBy(by, this.clock.now());

    if (restored === correction) {
      return correction;
    }

    await this.transaction.inTransaction(async () => {
      await this.corrections.save(restored);
      await this.corrections.causeRead([restored.id]);

      if (restored.causeReadAfterRecording) {
        await this.corrections.readCauseLater(restored.id);
      }

      const grouping = await this.groupings.ofTask(restored.taskId);
      const again = grouping?.decidedAgain();

      if (grouping && again && again !== grouping) {
        await this.groupings.save(again);
      }
    });
    await this.judgedAgain(restored);

    this.logger.info(
      {
        correctionId: restored.id.value,
        taskId: restored.taskId.value,
        by: by.value,
      },
      'Undid the retraction of a correction',
    );

    return restored;
  }

  // Insights judges the run's station success again; a failure there leaves it to Insights' own repair.
  private async judgedAgain(correction: Correction): Promise<void> {
    try {
      await this.success.sendBackCauseChanged([correction.runId]);
    } catch (error) {
      this.logger.warn(
        { err: error, runId: correction.runId.value },
        'Could not judge the run again after its correction was retracted or restored',
      );
    }
  }

  // A person dismissed the review on GitHub: the correction its body recorded is retracted.
  async reviewDismissed(
    workspaceId: WorkspaceId,
    reviewId: number,
  ): Promise<void> {
    for (const each of await this.corrections.withKeyIn(
      workspaceId,
      reviewKeyOf(reviewId),
    )) {
      await this.retract(each, null);
    }
  }

  // The review's correction was just recorded: one whose dismissal came first, while recording it waited for a retry, is retracted now.
  async reviewRecorded(
    workspaceId: WorkspaceId,
    pullRequest: string,
    reviewId: number,
  ): Promise<void> {
    if (await this.dismissals.dismissed(workspaceId, pullRequest, reviewId)) {
      await this.reviewDismissed(workspaceId, reviewId);
    }
  }
}
