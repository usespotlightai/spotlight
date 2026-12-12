import type { RememberCommand } from '@memory/application/commands/remember.command';
import type { RunProposing } from '@memory/application/services/run-proposing.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export class RememberHandler implements CommandHandlerPort<
  RememberCommand,
  string
> {
  constructor(private readonly proposing: RunProposing) {}

  async execute(command: RememberCommand): Promise<string> {
    try {
      const input = command.remembering;

      return await this.proposing.proposed(
        command.runId,
        command.runnerId,
        ({ remembering, id, at, now }) =>
          remembering.proposalOf({
            id,
            remembered: {
              body: input.body,
              scope: input.scope,
              paths: input.paths,
            },
            at,
            now,
          }),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
