import type { SandboxServersPort } from '@runners/application/ports/sandbox-servers.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { StartServerCommand } from '@work/application/commands/start-server.command';
import type { ServerStartOutcome } from '@work/application/dto/server-start.dto';
import type { WorkingCopyTargets } from '@work/application/services/working-copy-targets.service';

export class StartServerHandler implements CommandHandlerPort<
  StartServerCommand,
  ServerStartOutcome | null
> {
  constructor(
    private readonly targets: WorkingCopyTargets,
    private readonly servers: SandboxServersPort,
  ) {}

  async execute(
    command: StartServerCommand,
  ): Promise<ServerStartOutcome | null> {
    try {
      const found = await this.targets.workingCopyOf(
        UserId.of(command.viewerId),
        { kind: 'task', id: command.taskId },
        null,
      );

      return found
        ? await this.servers.start(
            found.workspaceId.value,
            found.key,
            command.port,
          )
        : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
