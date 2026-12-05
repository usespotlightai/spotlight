import type { SandboxForwardsPort } from '@runners/application/ports/sandbox-forwards.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ForwardServerCommand } from '@work/application/commands/forward-server.command';
import type { ServerForwardDto } from '@work/application/dto/server-forward.dto';
import type { WorkingCopyTargets } from '@work/application/services/working-copy-targets.service';

export class ForwardServerHandler implements CommandHandlerPort<
  ForwardServerCommand,
  ServerForwardDto | null
> {
  constructor(
    private readonly targets: WorkingCopyTargets,
    private readonly forwards: SandboxForwardsPort,
  ) {}

  async execute(
    command: ForwardServerCommand,
  ): Promise<ServerForwardDto | null> {
    try {
      const found = await this.targets.workingCopyOf(
        UserId.of(command.viewerId),
        { kind: 'task', id: command.taskId },
        null,
      );

      return found
        ? await this.forwards.hold(
            found.workspaceId.value,
            found.key,
            command.port,
            command.viewerId,
          )
        : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
