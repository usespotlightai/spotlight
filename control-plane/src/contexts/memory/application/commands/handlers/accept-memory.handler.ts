import type { AcceptMemoryCommand } from '@memory/application/commands/accept-memory.command';
import type { MemoryAccess } from '@memory/application/services/memory-access.service';
import { UnknownMemoryError } from '@memory/domain/exceptions/unknown-memory.error';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class AcceptMemoryHandler implements CommandHandlerPort<
  AcceptMemoryCommand,
  void
> {
  constructor(
    private readonly access: MemoryAccess,
    private readonly sets: MemoryProposalSetRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: AcceptMemoryCommand): Promise<void> {
    try {
      const reviewing = await this.access.toDecide(
        TeamId.of(command.teamId),
        TaskId.of(command.taskId),
        UserId.of(command.viewerId),
      );

      if (!reviewing) {
        throw new UnknownMemoryError(command.proposalId);
      }

      await this.transaction.inTransaction(async () => {
        const set = await this.sets.forTaskLocked(reviewing.task.id);

        if (!set) {
          throw new UnknownMemoryError(command.proposalId);
        }

        await this.sets.save(
          set.accept({
            runId: RunId.of(command.runId),
            id: MemoryProposalId.of(command.proposalId),
            by: reviewing.access.by,
            at: this.clock.now(),
          }),
        );
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
