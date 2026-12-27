import type {
  AgentSettingsDto,
  TeamAgentDto,
} from '@agents/application/dto/team-agent.dto';
import { recordOf } from '@agents/application/services/agent-records.service';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { TeamStanding } from '@agents/domain/services/agent-rights';

export const TeamAgentMapper = {
  toDto(agent: Agent): TeamAgentDto {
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
      createdAt: agent.createdAt,
    };
  },

  toSettings(agent: Agent, standing: TeamStanding): AgentSettingsDto {
    const rights = agent.rightsOf(standing);

    return {
      ...recordOf(agent),
      ...TeamAgentMapper.toDto(agent),
      rights: {
        describes: rights.describes,
        limits: rights.limits,
        pauses: rights.pauses,
      },
    };
  },
};
