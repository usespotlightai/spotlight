import type { ReviseNotebookCommand } from '@agents/application/commands/revise-notebook.command';
import type { NotebooksPort } from '@agents/application/ports/notebooks.port';
import type { SeenAgents } from '@agents/application/services/seen-agents.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

/** Gives back the number of the new revision, or null when there is no such agent for this person. */
export class ReviseNotebookHandler implements CommandHandlerPort<
  ReviseNotebookCommand,
  number | null
> {
  constructor(
    private readonly agents: SeenAgents,
    private readonly notebooks: NotebooksPort,
  ) {}

  async execute(command: ReviseNotebookCommand): Promise<number | null> {
    try {
      const seen = await this.agents.sharedWith(
        command.agentId,
        command.userId,
      );

      return (
        seen &&
        (await this.notebooks.revise({
          agentId: seen.agent.id,
          base: command.base,
          body: command.body,
          by: { kind: 'person', userId: UserId.of(command.userId) },
        }))
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
