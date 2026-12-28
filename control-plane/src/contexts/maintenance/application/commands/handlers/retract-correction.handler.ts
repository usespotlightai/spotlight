import type { RetractCorrectionCommand } from '@maintenance/application/commands/retract-correction.command';
import type { TaskCorrectionDto } from '@maintenance/application/dto/maintenance.dto';
import type { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import {
  type TeamCorrections,
  taskCorrectionOf,
} from '@maintenance/application/services/team-corrections.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { CorrectionVersionConflictError } from '@maintenance/domain/exceptions/correction-version-conflict.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { onTheLatest } from '@shared-kernel/application/services/on-the-latest';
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
      // Spotlight writes it too, as when grouping sorts it: that is no reason to refuse the person.
      const changed = await onTheLatest(
        (error) => error instanceof CorrectionVersionConflictError,
        () => this.changed(command),
      );

      return taskCorrectionOf(
        changed,
        await this.corrections.causeUnknownOf([changed.id]),
        true,
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async changed(
    command: RetractCorrectionCommand,
  ): Promise<Correction> {
    const correction = await this.seen.toChange(command);
    const by = UserId.of(command.viewerId);

    return command.retracted
      ? this.retractions.retract(correction, by)
      : this.retractions.restore(correction, by);
  }
}
