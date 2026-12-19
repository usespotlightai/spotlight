import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { RetryHeldHarnessesCommand } from '@runs/application/commands/harness-hold.commands';
import type { HarnessHolds } from '@runs/application/services/harness-holds.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

// False when the caller is no member of the workspace.
export class RetryHeldHarnessesHandler implements CommandHandlerPort<
  RetryHeldHarnessesCommand,
  boolean
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly holds: HarnessHolds,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: RetryHeldHarnessesCommand): Promise<boolean> {
    try {
      const membership = await this.access.inWorkspace(
        command.slug,
        UserId.of(command.viewerId),
      );

      if (!membership) {
        return false;
      }

      await this.holds.retriedIn(
        membership.workspaceId,
        HarnessId.of(command.harness),
        this.clock.now(),
      );

      return true;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
