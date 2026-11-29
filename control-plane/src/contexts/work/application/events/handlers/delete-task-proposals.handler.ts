import type { TaskDeleted } from '@work/domain/events/task-deleted.event';
import type { TaskProposalSetRepository } from '@work/domain/repositories/task-proposal-set.repository';

export class DeleteTaskProposals {
  constructor(private readonly proposalSets: TaskProposalSetRepository) {}

  async on(event: TaskDeleted): Promise<void> {
    const set = await this.proposalSets.find(event.taskId);

    if (set) {
      await this.proposalSets.remove(set);
    }
  }
}
