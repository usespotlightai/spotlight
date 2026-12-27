import type { RetractCorrectionCommand } from '@maintenance/application/commands/retract-correction.command';
import type { TaskCorrectionDto } from '@maintenance/application/dto/maintenance.dto';
import type { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import {
  type TeamCorrections,
  taskCorrectionOf,
} from '@maintenance/application/services/team-corrections.service';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class RetractCorrectionHandler implements CommandHandlerPort<
  RetractCorrectionCommand,
  TaskCorrectionDto
> {
  constructor(
    private readonly seen: TeamCorrections,
    private readonly retractions: CorrectionRetractions,
    private readonly corrections: Pick<CorrectionRepository, 'causeUnknownOf'>,
  ) {}

  async execute(command: RetractCorrectionCommand): Promise<TaskCorrectionDto> {
    try {
      const correction = await this.seen.toChange(command);
      const by = UserId.of(command.viewerId);

      const changed = command.retracted
        ? await this.retractions.retract(correction, by)
        : await this.retractions.restore(correction, by);

      return taskCorrectionOf(
        changed,
        await this.corrections.causeUnknownOf([changed.id]),
        true,
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
