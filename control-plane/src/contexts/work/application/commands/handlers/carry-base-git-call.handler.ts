import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { CarryBaseGitCallCommand } from '@work/application/commands/carry-base-git-call.command';
import type { BaseGitAnswerDto } from '@work/application/dto/git-call.dto';
import type { CarryBaseGitCall } from '@work/application/services/carry-base-git-call.service';

export class CarryBaseGitCallHandler implements CommandHandlerPort<
  CarryBaseGitCallCommand,
  BaseGitAnswerDto
> {
  constructor(private readonly carrying: CarryBaseGitCall) {}

  execute(command: CarryBaseGitCallCommand): Promise<BaseGitAnswerDto> {
    return this.carrying.carry(
      command.credential,
      command.buildId,
      command.repo,
      command.service,
      command.call,
    );
  }
}
