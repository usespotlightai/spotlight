import type { AddAgentCommand } from '@agents/application/commands/add-agent.command';
import type { HarnessesPort } from '@agents/application/ports/harnesses.port';
import type { PeoplePort } from '@agents/application/ports/people.port';
import { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import { AgentLook } from '@agents/domain/value-objects/agent-look.vo';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

/** Adds an agent in the app. Gives back its id, or null when there is no such team for this person. */
export class AddAgentHandler implements CommandHandlerPort<
  AddAgentCommand,
  string | null
> {
  constructor(
    private readonly people: PeoplePort,
    private readonly harnesses: HarnessesPort,
    private readonly agents: AgentRepository,
    private readonly ids: IdGeneratorPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: AddAgentCommand): Promise<string | null> {
    try {
      const standing = await this.people.standingOn(
        TeamId.of(command.teamId),
        command.actor.principal,
      );

      if (!standing) {
        return null;
      }

      const name = AgentName.of(command.name);
      const role = AgentRole.of(command.role);
      const look = command.avatar && AgentLook.of(command.avatar);
      const harnesses = await this.harnesses.usableIn(standing.workspaceId);

      return await this.transaction.inTransaction(async () => {
        const added = Agent.add({
          id: AgentId.of(this.ids.generate()),
          workspaceId: standing.workspaceId,
          teamId: standing.teamId,
          name,
          role,
          look,
          harnesses,
          roster: await this.agents.rosterOf(standing.teamId),
          standing,
          at: this.clock.now(),
          by: ChangeActor.of(command.actor, standing.workspaceId),
        });

        await this.agents.save(added);

        return added.id.value;
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
