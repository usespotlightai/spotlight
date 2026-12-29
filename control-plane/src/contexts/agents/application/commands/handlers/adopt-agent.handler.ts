import type { AdoptAgentCommand } from '@agents/application/commands/adopt-agent.command';
import type { AgentCompilerPort } from '@agents/application/ports/agent-compiler.port';
import { AgentProblems } from '@agents/application/rendering/agent-problems';
import { plannedAmong } from '@agents/domain/aggregates/routine.aggregate';
import { AgentNameTakenError } from '@agents/domain/exceptions/agent-name-taken.error';
import { AgentVersionConflictError } from '@agents/domain/exceptions/agent-version-conflict.error';
import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { StationReferenceLocksPort } from '@lines/application/ports/station-reference-locks.port';
import {
  forbiddenTo,
  type ResourceUpdated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

/** Applies what Terraform declares of an agent. One that was added in the app moves to Terraform with it. */
export class AdoptAgentHandler implements CommandHandlerPort<
  AdoptAgentCommand,
  ResourceUpdated | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly compiler: AgentCompilerPort,
    private readonly agents: AgentRepository,
    private readonly routines: RoutineRepository,
    private readonly locks: StationReferenceLocksPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: AdoptAgentCommand): Promise<ResourceUpdated | null> {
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

      const compiled = this.compiler.compile(command.definition);

      if (!compiled.ok) {
        return { outcome: 'invalid', problems: compiled.problems };
      }

      await this.transaction.inTransaction(async () => {
        await this.locks.lock(existing.teamId);
        // Nobody plans a routine for it in the app until this is stored.
        await this.agents.locked(id);
        await this.agents.save(
          existing.adopt(
            compiled.definition,
            plannedAmong(await this.routines.ofAgent(id)),
            {
              at: this.clock.now(),
              by: ChangeActor.of(command.actor, existing.workspaceId),
            },
          ),
        );
      });

      return { outcome: 'updated', id: id.value };
    } catch (error) {
      if (error instanceof AgentVersionConflictError) {
        const current = await this.agents.withId(id);

        return current
          ? { outcome: 'version-conflict', currentVersion: current.version }
          : null;
      }

      if (error instanceof InvalidAgentError) {
        return { outcome: 'invalid', problems: [AgentProblems.invalid(error)] };
      }

      if (error instanceof ImmutableFieldError) {
        return {
          outcome: 'invalid',
          problems: [AgentProblems.immutableField(error)],
        };
      }

      if (error instanceof AgentNameTakenError) {
        return {
          outcome: 'invalid',
          problems: [AgentProblems.nameTaken(error.agentName)],
        };
      }

      rethrowAsApplicationError(error);
    }
  }
}
