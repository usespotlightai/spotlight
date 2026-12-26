import type { ReviewDismissalsPort } from '@maintenance/application/ports/review-dismissals.port';
import type { RunSuccessPort } from '@maintenance/application/ports/run-success.port';
import type { StationCalibrationsPort } from '@maintenance/application/ports/station-calibrations.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { startedAtItsEnd } from '@maintenance/application/services/sorting-at-task-end';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { sendBackNoteOf } from '@maintenance/domain/services/send-back-notes';
import { afterOneMoreOpen } from '@maintenance/domain/services/sorting-rounds';
import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { reviewKeyOf } from '@maintenance/domain/value-objects/correction-source';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A team takes a correction back as no fault of the agent's, or undoes that. It stops counting against its run at once; outside cause reading lets its live patterns go as soon as they may, as for any cause found later. Each is recorded with who and when.
export class CorrectionRetractions {
  constructor(
    private readonly corrections: CorrectionRepository,
    private readonly groupings: Pick<
      TaskGroupingRepository,
      'ofTaskLocked' | 'add' | 'save'
    >,
    private readonly dismissals: ReviewDismissalsPort,
    private readonly success: RunSuccessPort,
    private readonly calibrations: StationCalibrationsPort,
    private readonly work: Pick<WorkPort, 'noteStation' | 'task'>,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  // A cause outside the run was found for a correction, or it was retracted, or undone: Insights judges the run's station success again (R11-P3-34).
  runJudgedAgain(runId: RunId): Promise<void> {
    return this.success.sendBackCauseChanged([runId]);
  }

  // The same, or grouping found it no mistake: the station's calibrations read their sides again from the verdicts they keep, each run judged on its send-back's cause as it is now (R11-P3-26, R11-P3-34). A person's send-back also bears on the run whose work they sent back, so that run's station reads its sides again too (R11-P3-49 follow-up).
  async calibrationsReread(
    stationId: StationId,
    correctionId: CorrectionId,
  ): Promise<void> {
    await this.calibrations.sidesChanged(stationId);

    const correction = firstOf(await this.corrections.find([correctionId]));
    const note = correction ? sendBackNoteOf(correction) : null;
    const sentBackAt = note
      ? await this.work.noteStation(note.taskId, note.position)
      : null;

    if (sentBackAt && !sentBackAt.equals(stationId)) {
      await this.calibrations.sidesChanged(sentBackAt);
    }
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

      const grouping = await this.groupings.ofTaskLocked(restored.taskId);

      if (!grouping) {
        // Its task finished while it was retracted, so nothing was sorted then.
        await startedAtItsEnd(
          { work: this.work, groupings: this.groupings },
          restored.taskId,
          [restored],
        );
        return;
      }

      const again = afterOneMoreOpen(grouping);

      if (again !== grouping) {
        await this.groupings.save(again);
      }
    });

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
