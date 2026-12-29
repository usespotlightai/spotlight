import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  AgentPresenceDto,
  AgentWaitsForDto,
} from '@work/application/dto/agent-presence.dto';
import type {
  AgentAsk,
  AgentPresence,
  AgentPresenceReaderPort,
} from '@work/application/ports/agent-presence-reader.port';
import type { ListAgentPresenceQuery } from '@work/application/queries/list-agent-presence.query';
import { agentMood } from '@work/domain/services/agent-mood';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';

const NOTHING: AgentPresence = {
  mainChatId: null,
  unread: false,
  atWork: [],
  asks: [],
  failedAt: null,
  mergedAt: null,
};

// Whoever reads it comes first, then a person by name, then the whole team.
const waitsFor = (
  asks: readonly AgentAsk[],
  viewer: UserId,
): AgentWaitsForDto | null => {
  if (asks.some((each) => each.of?.equals(viewer))) {
    return { kind: 'you', name: null };
  }

  const person = asks.find((each) => each.of !== null && each.name !== null);

  if (person) {
    return { kind: 'person', name: person.name };
  }

  return asks.length > 0 ? { kind: 'team', name: null } : null;
};

/** How each agent is that the person sees. What it says to its team stays with the team. */
export class ListAgentPresenceHandler implements QueryHandlerPort<
  ListAgentPresenceQuery,
  readonly AgentPresenceDto[] | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly agents: AgentsPort,
    private readonly presence: AgentPresenceReaderPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(
    query: ListAgentPresenceQuery,
  ): Promise<readonly AgentPresenceDto[] | null> {
    try {
      const viewer = UserId.of(query.viewerId);
      const access = await this.access.teamAccessIn(query.slug, viewer);

      if (!access) {
        return null;
      }

      const seen: { agent: TeamAgent; reads: boolean }[] = [];

      for (const team of access.teams.filter((each) => each.sees)) {
        const reads = TeamStanding.of({
          seesTeam: team.sees,
          actsOnTeam: team.actsOn,
          memberOfTeam: team.joined,
        }).readsTeamChats;

        for (const agent of await this.agents.ofTeam(team.teamId)) {
          seen.push({ agent, reads });
        }
      }

      const presences = await this.presence.of(
        seen.map(({ agent }) => agent.id),
        viewer,
      );

      return seen.map(({ agent, reads }) =>
        this.dtoOf(
          agent,
          reads,
          presences.get(agent.id.value) ?? NOTHING,
          viewer,
        ),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private dtoOf(
    agent: TeamAgent,
    reads: boolean,
    presence: AgentPresence,
    viewer: UserId,
  ): AgentPresenceDto {
    const running = presence.atWork.find((each) => each.progress !== 'queued');

    return {
      agentId: agent.id.value,
      mainChatId: reads ? presence.mainChatId : null,
      mood: agentMood(
        {
          runs: presence.atWork.map((each) => each.progress),
          asksSomebody: presence.asks.length > 0,
          active: agent.standing === 'active',
          failedAt: presence.failedAt,
          mergedAt: presence.mergedAt,
        },
        this.clock.now(),
      ),
      doing: reads ? (running?.about ?? null) : null,
      waitsFor: waitsFor(presence.asks, viewer),
      unread: reads && presence.unread,
    };
  }
}
