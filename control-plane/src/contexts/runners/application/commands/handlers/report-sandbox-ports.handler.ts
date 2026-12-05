import type { ReportSandboxPortsCommand } from '@runners/application/commands/sandbox.commands';
import type { SandboxServers } from '@runners/application/services/sandbox-servers.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export class ReportSandboxPortsHandler implements CommandHandlerPort<
  ReportSandboxPortsCommand,
  boolean
> {
  constructor(private readonly servers: SandboxServers) {}

  async execute(command: ReportSandboxPortsCommand): Promise<boolean> {
    try {
      return await this.servers.report(
        command.sandboxId,
        command.token,
        command.ports,
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
