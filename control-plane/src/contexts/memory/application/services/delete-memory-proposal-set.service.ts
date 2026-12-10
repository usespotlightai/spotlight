import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export class DeleteMemoryProposalSet {
  constructor(
    private readonly sets: MemoryProposalSetRepository,
    private readonly clock: ClockPort,
  ) {}

  /** Discards the task's proposals; its open pull requests close in the next drafting, and the set goes after. */
  async deleteForTask(taskId: TaskId): Promise<void> {
    const set = await this.sets.forTask(taskId);

    if (set && !set.isDiscarded) {
      await this.sets.save(set.discard(this.clock.now()));
    }
  }
}
