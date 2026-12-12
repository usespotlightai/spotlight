import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { reviewKeyOf } from '@maintenance/domain/value-objects/correction-source';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A team takes a correction back as no fault of the agent's, or undoes that. It stops counting against its run at once; outside cause reading lets its live patterns go as soon as they may, as for any cause found later.
export class CorrectionRetractions {
  constructor(
    private readonly corrections: CorrectionRepository,
    private readonly groupings: Pick<TaskGroupingRepository, 'ofTask' | 'save'>,
    private readonly transaction: TransactionPort,
  ) {}

  async retract(correction: Correction): Promise<Correction> {
    const retracted = correction.causedOutside('retracted');

    if (retracted === correction) {
      return correction;
    }

    await this.transaction.inTransaction(async () => {
      await this.corrections.save(retracted);
      await this.corrections.causeKnown(retracted.id, 'retracted');
    });

    return retracted;
  }

  // Undone, it is grouped afresh, so it joins the patterns it belongs to again.
  async restore(correction: Correction): Promise<Correction> {
    const restored = correction.restored();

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
      await this.retract(each);
    }
  }
}
