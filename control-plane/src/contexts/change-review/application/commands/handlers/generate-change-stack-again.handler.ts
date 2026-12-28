import type { GenerateChangeStackAgainCommand } from '@change-review/application/commands/generate-change-stack-again.command';
import type { TeamWorkAccess } from '@change-review/application/services/team-work-access.service';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { ChangeStackVersionConflictError } from '@change-review/domain/exceptions/change-stack-version-conflict.error';
import { UnknownChangeStackError } from '@change-review/domain/exceptions/unknown-change-stack.error';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

/** Drafts a failed stack once more. Of several people who ask at the same time, one is heard and the others are told so. */
export class GenerateChangeStackAgainHandler implements CommandHandlerPort<
  GenerateChangeStackAgainCommand,
  void
> {
  constructor(
    private readonly access: TeamWorkAccess,
    private readonly stacks: ChangeStackRepository,
  ) {}

  async execute(command: GenerateChangeStackAgainCommand): Promise<void> {
    try {
      const stack = await this.found(command.stackId);

      await this.access.actingOnStack(
        command.teamId,
        stack.visibility,
        command.viewerId,
        () => this.unknown(command.stackId),
      );

      try {
        await this.stacks.save(stack.generateAgain());
      } catch (error) {
        if (!(error instanceof ChangeStackVersionConflictError)) {
          throw error;
        }

        // Somebody else was first, so by now it is generated again and this says so.
        const latest = await this.found(command.stackId);
        await this.stacks.save(latest.generateAgain());
      }
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async found(stackId: string): Promise<ChangeStack> {
    const stack = await this.stacks.find(ChangeStackId.of(stackId));

    if (!stack) {
      throw this.unknown(stackId);
    }

    return stack;
  }

  private unknown(stackId: string): UnknownChangeStackError {
    return new UnknownChangeStackError(`Change stack ${stackId} not found.`);
  }
}
