import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { RestoreTaskProposalCommand } from '@work/application/commands/decide-task-proposal.command';
import type { TaskProposalDecisions } from '@work/application/services/task-proposal-decisions';

export class RestoreTaskProposalHandler implements CommandHandlerPort<
  RestoreTaskProposalCommand,
  void
> {
  constructor(private readonly decisions: TaskProposalDecisions) {}

  async execute(command: RestoreTaskProposalCommand): Promise<void> {
    try {
      await this.decisions.decide(command, (set) =>
        set.restore(command.number),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
