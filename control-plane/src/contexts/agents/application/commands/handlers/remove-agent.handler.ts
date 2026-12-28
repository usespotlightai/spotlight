import type { RemoveAgentCommand } from '@agents/application/commands/remove-agent.command';
import { AgentVersionConflictError } from '@agents/domain/exceptions/agent-version-conflict.error';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import {
  forbiddenTo,
  type ResourceDeleted,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

/** Deletes an agent that Terraform no longer declares. */
export class RemoveAgentHandler implements CommandHandlerPort<
  RemoveAgentCommand,
  ResourceDeleted | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly agents: AgentRepository,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: RemoveAgentCommand): Promise<ResourceDeleted | null> {
    const id = AgentId.of(command.agentId);

    try {
      const existing = await this.agents.withId(id);
      const permissions = existing
        ? await this.access.permissionsInWorkspaceOfTeam(
            existing.teamId,
            command.actor.principal,
          )
        : null;

      if (!existing || !permissions) {
        return null;
      }

      if (!permissions.configures) {
        return forbiddenTo('configure');
      }

      existing.assertVersion(command.expectedVersion);

      await this.agents.save(
        existing.remove({
          at: this.clock.now(),
          by: ChangeActor.of(command.actor, existing.workspaceId),
        }),
      );

      return { outcome: 'deleted' };
    } catch (error) {
      if (error instanceof AgentVersionConflictError) {
        const current = await this.agents.withId(id);

        return current
          ? { outcome: 'version-conflict', currentVersion: current.version }
          : null;
      }

      rethrowAsApplicationError(error);
    }
  }
}
