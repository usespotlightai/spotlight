import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { AcceptTaskProposalCommand } from '@work/application/commands/decide-task-proposal.command';
import type { TaskProposalDecisions } from '@work/application/services/task-proposal-decisions';

export class AcceptTaskProposalHandler implements CommandHandlerPort<
  AcceptTaskProposalCommand,
  void
> {
  constructor(private readonly decisions: TaskProposalDecisions) {}

  async execute(command: AcceptTaskProposalCommand): Promise<void> {
    try {
      await this.decisions.decide(command, (set, { by, at }) =>
        set.accept(command.number, by, at),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
