import type { DraftViewedChangeStacksCommand } from '@change-review/application/commands/draft-viewed-change-stacks.command';
import type { HeldStacks } from '@change-review/application/services/held-stacks.service';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export class DraftViewedChangeStacksHandler implements CommandHandlerPort<
  DraftViewedChangeStacksCommand,
  void
> {
  constructor(private readonly held: HeldStacks) {}

  async execute(command: DraftViewedChangeStacksCommand): Promise<void> {
    try {
      await this.held.viewed(
        command.stackIds.map((id) => ChangeStackId.of(id)),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
