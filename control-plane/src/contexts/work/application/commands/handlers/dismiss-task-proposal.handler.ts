import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { DismissTaskProposalCommand } from '@work/application/commands/decide-task-proposal.command';
import type { TaskProposalDecisions } from '@work/application/services/task-proposal-decisions';

export class DismissTaskProposalHandler implements CommandHandlerPort<
  DismissTaskProposalCommand,
  void
> {
  constructor(private readonly decisions: TaskProposalDecisions) {}

  async execute(command: DismissTaskProposalCommand): Promise<void> {
    try {
      await this.decisions.decide(command, (set, { at }) =>
        set.dismiss(command.number, at),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
