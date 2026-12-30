import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { NamedAgents } from '@work/application/services/named-agents.service';
import type { WorkAccess } from '@work/application/services/work-access.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import { UnknownChatAgentError } from '@work/domain/exceptions/unknown-chat-agent.error';
import { UnknownChatHarnessError } from '@work/domain/exceptions/unknown-chat-harness.error';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';

type ThreadSetup = Pick<
  Parameters<typeof Chat.startThread>[0],
  | 'workspaceId'
  | 'teamId'
  | 'agent'
  | 'harness'
  | 'model'
  | 'effort'
  | 'repositories'
  | 'lines'
  | 'newId'
>;

// Who may start a thread with an agent, and what the agent works with there.
export class TeamThreads {
  constructor(
    private readonly access: WorkAccess,
    private readonly agents: AgentsPort,
    private readonly named: NamedAgents,
    private readonly lines: LineMapsPort,
    private readonly launch: HarnessLaunchPort,
    private readonly ids: IdGeneratorPort,
  ) {}

  async agentFor(
    { teamId: team, agentId }: { teamId: string; agentId: string },
    by: UserId,
  ): Promise<TeamAgent> {
    const teamId = TeamId.of(team);
    const agent = await this.agents.find(AgentId.of(agentId));
    const opens =
      agent?.teamId.equals(teamId) === true &&
      (await this.access.opensChat(
        { startedBy: null, scope: ChatScope.main(agent.id), teamId },
        by,
      ));

    if (!agent || !opens) {
      throw new UnknownChatAgentError(agentId);
    }

    return agent;
  }

  async setupOf(agent: TeamAgent, main: Chat): Promise<ThreadSetup> {
    return {
      workspaceId: agent.workspaceId,
      teamId: agent.teamId,
      agent: agent.id,
      harness: this.harnessOf(agent, main),
      model: agent.harness ? agent.model : null,
      effort: agent.harness ? agent.effort : null,
      repositories: await this.named.repositoriesOf(agent),
      lines: await this.lines.ofTeam(agent.teamId),
      newId: () => this.ids.generate(),
    };
  }

  // An agent that its team did not set up yet works with the first harness there is.
  private harnessOf(agent: TeamAgent, main: Chat): HarnessId {
    const chosen = agent.harness ?? main.harness;

    if (chosen) {
      return chosen;
    }

    const first = firstOf(this.launch.catalogue());

    if (!first) {
      throw new UnknownChatHarnessError('');
    }

    return HarnessId.of(first.id);
  }
}
