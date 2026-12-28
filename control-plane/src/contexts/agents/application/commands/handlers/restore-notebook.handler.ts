import type { RestoreNotebookCommand } from '@agents/application/commands/restore-notebook.command';
import type { NotebooksPort } from '@agents/application/ports/notebooks.port';
import type { SeenAgents } from '@agents/application/services/seen-agents.service';
import type { NotebookRepository } from '@agents/domain/repositories/notebook.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

/** Writes an earlier revision again as the newest one. Null when there is no such agent or revision for this person. */
export class RestoreNotebookHandler implements CommandHandlerPort<
  RestoreNotebookCommand,
  number | null
> {
  constructor(
    private readonly agents: SeenAgents,
    private readonly stored: NotebookRepository,
    private readonly notebooks: NotebooksPort,
  ) {}

  async execute(command: RestoreNotebookCommand): Promise<number | null> {
    try {
      const seen = await this.agents.sharedWith(
        command.agentId,
        command.userId,
      );
      const earlier =
        seen && (await this.stored.revision(seen.agent.id, command.revision));

      return (
        earlier &&
        (await this.notebooks.revise({
          agentId: seen.agent.id,
          base: command.base,
          body: earlier.body.value,
          by: { kind: 'person', userId: UserId.of(command.userId) },
        }))
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
