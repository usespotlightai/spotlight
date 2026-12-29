import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { AgentPresenceDto } from '@work/application/dto/agent-presence.dto';
import type {
  AgentPresence,
  AgentPresenceReaderPort,
} from '@work/application/ports/agent-presence-reader.port';
import type { ListAgentPresenceQuery } from '@work/application/queries/list-agent-presence.query';
import { agentWaitsFor } from '@work/application/read-models/agent-waits-for';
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
    const runs = presence.atWork.filter((each) => each.progress !== 'queued');
    // What it does in its main chat comes first: everybody on the team waits for that.
    const running = runs.find((each) => each.thread === null) ?? firstOf(runs);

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
      inThread:
        reads && running?.thread
          ? agentWaitsFor([running.thread], viewer)
          : null,
      waitsFor: agentWaitsFor(presence.asks, viewer),
      unread: reads && presence.unread,
    };
  }
}
