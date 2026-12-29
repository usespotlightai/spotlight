import type { RepairSendBacksCommand } from '@insights/application/commands/repair-send-backs.command';
import type { SendBacksRepairDto } from '@insights/application/dto/send-backs-repair.dto';
import type { RepairSendBacks } from '@insights/application/services/repair-send-backs.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// The caller authorises the operator of the deployment. This handler does no permission check.
export class RepairSendBacksHandler implements CommandHandlerPort<
  RepairSendBacksCommand,
  SendBacksRepairDto
> {
  constructor(private readonly repairing: RepairSendBacks) {}

  async execute(command: RepairSendBacksCommand): Promise<SendBacksRepairDto> {
    try {
      return await this.repairing.page({
        after: nonEmpty(command.after) ? TaskId.of(command.after) : null,
        limit: command.limit,
        save: command.save,
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
