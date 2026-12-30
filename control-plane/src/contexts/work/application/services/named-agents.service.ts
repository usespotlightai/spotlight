import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import { distinct } from '@shared-kernel/domain/distinct';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { ToolDeclarationMapper } from '@work/application/mappers/tool-declaration.mapper';
import type { ChatReaderPort } from '@work/application/ports/chat-reader.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TeamIntegrationsPort } from '@work/application/ports/team-integrations.port';
import type {
  BriefedAgent,
  ChatPeople,
  ThreadStart,
} from '@work/application/rendering/chat-briefing';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatMessage } from '@work/domain/entities/chat-message.entity';
import { AgentToolRights } from '@work/domain/services/agent-tool-rights';
import { repositoriesPlacedTogether } from '@work/domain/services/chat-placement';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';

// What a chat takes from the named agent in it.
export class NamedAgents {
  constructor(
    private readonly agents: AgentsPort,
    private readonly lines: LineMapsPort,
    private readonly people: PersonReaderPort,
    private readonly teams: TeamDirectoryPort,
    private readonly integrations: Pick<TeamIntegrationsPort, 'provided'>,
    private readonly mainChats: Pick<ChatReaderPort, 'mainMessage'>,
  ) {}

  // The integration tools that its team gave it.
  async toolsFor(chat: Chat): Promise<readonly DeclaredTool[]> {
    const agent = await this.agentIn(chat);

    return agent && agent.tools.length > 0
      ? (
          await this.integrations.provided(
            chat.teamId,
            agent.tools.map((each) => each.value),
          )
        )
          .map((each) => ToolDeclarationMapper.toDeclared(each))
          .filter((each) => AgentToolRights.allows(agent.tools, each.tool))
      : [];
  }

  async mayUse(chat: Chat, tool: Tool): Promise<boolean> {
    const agent = await this.agentIn(chat);

    return agent !== null && AgentToolRights.allows(agent.tools, tool);
  }

  // What its next run works with. Null while its agent has no harness.
  async setupFor(chat: Chat): Promise<ChatSetup | null> {
    const agent = await this.agentIn(chat);
    // A thread that nobody started has no harness of its own yet.
    const harness =
      (chat.scope.isMain ? null : chat.harness) ?? agent?.harness ?? null;

    if (!harness) {
      return null;
    }

    const follows = agent?.harness?.equals(harness) ?? false;

    return ChatSetup.of({
      harness,
      model: agent && follows ? agent.model : chat.model,
      effort: agent && follows ? agent.effort : chat.effort,
      repositories:
        agent && (chat.scope.isMain || chat.harness === null)
          ? await this.repositoriesOf(agent)
          : chat.repositories,
    });
  }

  async briefed(chat: Chat): Promise<BriefedAgent | null> {
    const agent = await this.agentIn(chat);

    return agent
      ? {
          name: agent.name,
          role: agent.role,
          prompt: agent.prompt,
          team: await this.membersOf(chat),
          colleagues: (await this.agents.ofTeam(agent.teamId))
            .filter((each) => !each.id.equals(agent.id))
            .map(({ name, role }) => ({ name, role })),
        }
      : null;
  }

  // The message that a thread is about. Null for a chat that did not start from one.
  async startOf(chat: Chat): Promise<ThreadStart | null> {
    const { agent, startedFrom } = chat.scope;

    return agent && startedFrom
      ? this.mainChats.mainMessage(agent, startedFrom)
      : null;
  }

  // Null once it is gone.
  async nameOf(agent: AgentId): Promise<string | null> {
    return (await this.agents.find(agent))?.name ?? null;
  }

  async exists(agent: AgentId): Promise<boolean> {
    return (await this.agents.find(agent)) !== null;
  }

  async isPaused(chat: Chat): Promise<boolean> {
    return (await this.agentIn(chat))?.paused ?? false;
  }

  // A paused agent, and one at its ceiling, only answers people.
  async worksByItself(chat: Chat): Promise<boolean> {
    return (await this.agentIn(chat))?.standing === 'active';
  }

  // Only a shared chat has to say who wrote each message.
  async peopleIn(
    chat: Chat,
    messages: readonly ChatMessage[] = chat.messages,
  ): Promise<ChatPeople> {
    if (!chat.scope.isShared) {
      return new Map();
    }

    const found = await this.people.findMany(
      distinct(messages.flatMap((each) => (each.author ? [each.author] : []))),
    );

    return new Map([...found].map(([id, person]) => [id, person.name]));
  }

  private async membersOf(chat: Chat): Promise<readonly string[]> {
    const team = await this.teams.find(chat.teamId);
    const people = await this.people.findMany(team?.members ?? []);

    return [...people.values()].map((each) => each.name).sort();
  }

  private async agentIn(chat: Chat): Promise<TeamAgent | null> {
    return chat.scope.agent ? this.agents.find(chat.scope.agent) : null;
  }

  async repositoriesOf(agent: TeamAgent): Promise<readonly Repository[]> {
    const lines = await this.lines.ofTeam(agent.teamId);
    const wanted =
      agent.repositories === 'all'
        ? distinct(lines.flatMap((line) => line.repositories.all))
        : agent.repositories;

    return repositoriesPlacedTogether(wanted, lines);
  }
}
