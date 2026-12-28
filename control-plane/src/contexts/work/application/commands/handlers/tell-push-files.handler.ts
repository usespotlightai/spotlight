import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TellPushFilesCommand } from '@work/application/commands/tell-push-files.command';
import type { PushFiles } from '@work/application/services/push-files.service';

export class TellPushFilesHandler implements CommandHandlerPort<
  TellPushFilesCommand,
  void
> {
  constructor(private readonly files: PushFiles) {}

  async execute(command: TellPushFilesCommand): Promise<void> {
    await this.files
      .told(command.runId, command.runnerId, command.repo, command.pushes)
      .catch(rethrowAsApplicationError);
  }
}
