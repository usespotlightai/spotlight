import type { KeepSandboxServersCommand } from '@runners/application/commands/sandbox.commands';
import type { SandboxServers } from '@runners/application/services/sandbox-servers.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export class KeepSandboxServersHandler implements CommandHandlerPort<
  KeepSandboxServersCommand,
  boolean
> {
  constructor(private readonly servers: SandboxServers) {}

  async execute(command: KeepSandboxServersCommand): Promise<boolean> {
    try {
      return await this.servers.keep(
        command.sandboxId,
        command.token,
        command.servers,
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
