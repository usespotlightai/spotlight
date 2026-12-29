import type { LockTerraformStateCommand } from '@configuration/application/commands/lock-terraform-state.command';
import type { StateChanged } from '@configuration/application/dto/terraform-state-outcomes.dto';
import { TerraformLockBody } from '@configuration/application/mappers/terraform-lock-body.mapper';
import { rereadingStateOnConflict } from '@configuration/application/services/rereading-state-on-conflict';
import type { TerraformStates } from '@configuration/application/services/terraform-states.service';
import { TerraformStateLockedError } from '@configuration/domain/exceptions/terraform-state-locked.error';
import type { TerraformStateRepository } from '@configuration/domain/repositories/terraform-state.repository';
import { PrincipalRef } from '@configuration/domain/value-objects/principal-ref.vo';
import { StateName } from '@configuration/domain/value-objects/state-name.vo';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { forbiddenTo } from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export class LockTerraformStateHandler implements CommandHandlerPort<
  LockTerraformStateCommand,
  StateChanged
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly named: TerraformStates,
    private readonly states: TerraformStateRepository,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: LockTerraformStateCommand): Promise<StateChanged> {
    try {
      return await rereadingStateOnConflict(() => this.lock(command));
    } catch (error) {
      if (error instanceof TerraformStateLockedError) {
        return { outcome: 'locked', holder: error.holder.asWritten };
      }

      rethrowAsApplicationError(error);
    }
  }

  private async lock(
    command: LockTerraformStateCommand,
  ): Promise<StateChanged> {
    const permissions = await this.access.permissionsInSlug(
      command.slug,
      command.actor.principal,
    );

    if (!permissions) {
      return null;
    }

    if (!permissions.plans) {
      return forbiddenTo('plan');
    }

    const lock = TerraformLockBody.lockOf(
      command.info,
      PrincipalRef.of(command.actor.principal),
      this.clock.now(),
    );
    const state = await this.named.named(
      permissions.workspaceId,
      StateName.of(command.name),
    );
    const locked = state.lockAs(lock);

    if (locked !== state) {
      await this.states.save(locked);
    }

    return { outcome: 'done' };
  }
}
