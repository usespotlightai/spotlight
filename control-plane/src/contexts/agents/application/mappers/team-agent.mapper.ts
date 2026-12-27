import type {
  AgentSettingsDto,
  AgentStanding,
  TeamAgentDto,
} from '@agents/application/dto/team-agent.dto';
import { recordOf } from '@agents/application/services/agent-records.service';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { TeamStanding } from '@agents/domain/services/agent-rights';

const standingOf = (agent: Agent, atCeiling: boolean): AgentStanding => {
  if (agent.paused) {
    return 'paused';
  }

  return atCeiling ? 'at-ceiling' : 'active';
};

export const TeamAgentMapper = {
  toDto(agent: Agent, atCeiling: boolean): TeamAgentDto {
    const { id, teamId, key, name, role, avatar, managedBy } = recordOf(agent);

    return {
      id,
      teamId,
      key,
      name,
      role,
      avatar,
      managedBy,
      paused: agent.paused,
      standing: standingOf(agent, atCeiling),
      createdAt: agent.createdAt,
    };
  },

  toSettings(
    agent: Agent,
    atCeiling: boolean,
    standing: TeamStanding,
  ): AgentSettingsDto {
    const rights = agent.rightsOf(standing);

    return {
      ...recordOf(agent),
      ...TeamAgentMapper.toDto(agent, atCeiling),
      rights: {
        describes: rights.describes,
        limits: rights.limits,
        pauses: rights.pauses,
      },
    };
  },
};
