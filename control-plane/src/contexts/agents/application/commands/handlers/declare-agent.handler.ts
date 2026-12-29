import type { DeclareAgentCommand } from '@agents/application/commands/declare-agent.command';
import type { AgentCompilerPort } from '@agents/application/ports/agent-compiler.port';
import type { HarnessesPort } from '@agents/application/ports/harnesses.port';
import { AgentProblems } from '@agents/application/rendering/agent-problems';
import { Agent } from '@agents/domain/aggregates/agent.aggregate';
import { AgentAlreadyExistsError } from '@agents/domain/exceptions/agent-already-exists.error';
import { AgentNameTakenError } from '@agents/domain/exceptions/agent-name-taken.error';
import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { StationReferenceLocksPort } from '@lines/application/ports/station-reference-locks.port';
import {
  forbiddenTo,
  type ResourceCreated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { IdempotentCreatesPort } from '@shared-kernel/application/ports/idempotent-creates.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { createIdempotently } from '@shared-kernel/application/services/create-idempotently';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { IdempotencyKey } from '@shared-kernel/domain/value-objects/idempotency-key.vo';
import { TeamAddress } from '@shared-kernel/domain/value-objects/team-address.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

/** Creates an agent that Terraform declares. */
export class DeclareAgentHandler implements CommandHandlerPort<
  DeclareAgentCommand,
  ResourceCreated | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly teams: TeamDirectoryPort,
    private readonly compiler: AgentCompilerPort,
    private readonly harnesses: HarnessesPort,
    private readonly agents: AgentRepository,
    private readonly locks: StationReferenceLocksPort,
    private readonly creates: IdempotentCreatesPort,
    private readonly ids: IdGeneratorPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: DeclareAgentCommand): Promise<ResourceCreated | null> {
    try {
      const permissions = await this.access.permissionsInWorkspaceOfTeam(
        TeamId.of(command.teamId),
        command.actor.principal,
      );

      if (!permissions) {
        return null;
      }

      if (!permissions.configures) {
        return forbiddenTo('configure');
      }

      const team = await this.teams.find(permissions.teamId);

      if (!team) {
        return null;
      }

      const compiled = this.compiler.compile(command.definition);

      if (!compiled.ok) {
        return { outcome: 'invalid', problems: compiled.problems };
      }

      const { definition } = compiled;
      const harnesses = await this.harnesses.usableIn(team.workspaceId);

      try {
        return await this.transaction.inTransaction(() =>
          createIdempotently(
            this.creates,
            {
              by: command.actor.principal.toString(),
              key: IdempotencyKey.of(command.idempotencyKey),
              request: {
                agent: 'create',
                teamId: command.teamId,
                definition: command.definition,
              },
            },
            async () => {
              await this.locks.lock(team.id);

              const declared = Agent.declare({
                id: AgentId.of(this.ids.generate()),
                workspaceId: team.workspaceId,
                teamId: team.id,
                definition,
                harnesses,
                roster: await this.agents.rosterOf(team.id),
                at: this.clock.now(),
                by: ChangeActor.of(command.actor, team.workspaceId),
              });

              await this.agents.save(declared);

              return declared.id.value;
            },
          ),
        );
      } catch (error) {
        if (error instanceof AgentAlreadyExistsError) {
          return {
            outcome: 'already-exists',
            address: TeamAddress.of(team.key, definition.key.value).toString(),
          };
        }

        if (error instanceof AgentNameTakenError) {
          return {
            outcome: 'invalid',
            problems: [AgentProblems.nameTaken(error.agentName)],
          };
        }

        throw error;
      }
    } catch (error) {
      if (error instanceof InvalidAgentError) {
        return { outcome: 'invalid', problems: [AgentProblems.invalid(error)] };
      }

      rethrowAsApplicationError(error);
    }
  }
}
