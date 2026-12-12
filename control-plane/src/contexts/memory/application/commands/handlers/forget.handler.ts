import type { ForgetCommand } from '@memory/application/commands/forget.command';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type { RunProposing } from '@memory/application/services/run-proposing.service';
import { UnknownMemoryError } from '@memory/domain/exceptions/unknown-memory.error';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { firstOf } from '@shared-kernel/domain/item-at';

export class ForgetHandler implements CommandHandlerPort<
  ForgetCommand,
  string
> {
  constructor(
    private readonly proposing: RunProposing,
    private readonly standing: StandingMemoriesPort,
  ) {}

  async execute(command: ForgetCommand): Promise<string> {
    try {
      const key = MemoryKey.parse(command.key);

      return await this.proposing.proposed(
        command.runId,
        command.runnerId,
        async ({ remembering, teamId, id, at, now }) => {
          const memory = firstOf(
            await this.standing.withKeys(teamId, [key], null),
          );

          if (!memory) {
            throw new UnknownMemoryError(key.value);
          }

          return remembering.forgettingOf({
            id,
            memory,
            because: command.because,
            at,
            now,
          });
        },
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
