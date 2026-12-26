import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { InboxRequestsPort } from '@work/application/ports/inbox-requests.port';
import type { TaskProposalAcceptanceFailed } from '@work/domain/events/task-proposal-acceptance-failed.event';
import type { TaskProposalBecameTask } from '@work/domain/events/task-proposal-became-task.event';
import type { TaskProposalDismissed } from '@work/domain/events/task-proposal-dismissed.event';
import type { TaskProposalRestored } from '@work/domain/events/task-proposal-restored.event';
import type { TaskProposalsReplaced } from '@work/domain/events/task-proposals-replaced.event';
import type { TaskProposedByRun } from '@work/domain/events/task-proposed-by-run.event';
import type { TaskProposalSetRepository } from '@work/domain/repositories/task-proposal-set.repository';

const FORM = 'task-proposals';

export type TaskProposalsChanged =
  | TaskProposedByRun
  | TaskProposalsReplaced
  | TaskProposalDismissed
  | TaskProposalRestored
  | TaskProposalBecameTask
  | TaskProposalAcceptanceFailed;

export class TaskProposalInbox {
  constructor(
    private readonly inboxRequests: InboxRequestsPort,
    private readonly proposalSets: TaskProposalSetRepository,
    private readonly transaction: TransactionPort,
  ) {}

  on(event: TaskProposalsChanged): Promise<void> {
    const request = {
      taskId: event.taskId,
      form: FORM,
      about: event.runId.value,
    } as const;

    return this.transaction.inTransaction(async () => {
      const set = await this.proposalSets.findLocked(event.taskId);
      const newestAt = set?.newestOpenOf(event.runId) ?? null;

      if (set && newestAt) {
        await this.inboxRequests.askAgain({
          ...request,
          asks: set.openOf(event.runId),
          newestAt,
        });
        return;
      }

      await this.inboxRequests.settle(request);
    });
  }
}
