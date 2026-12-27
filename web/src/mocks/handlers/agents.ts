import type { RequestHandler } from 'msw';

import type { AddAgentRequestDto, AgentSettingsResponseDto } from '@/lib/api';
import { api, json, problem } from '@/mocks/http';
import { agentStore, teamAgent } from '@/mocks/world/agents';
import { partial } from '@/test/partial';

const MOST = 10;

export const agentHandlers: readonly RequestHandler[] = [
  api.get('/workspaces/:slug/agents', () => json(agentStore().agents)),

  api.post<AddAgentRequestDto>(
    '/teams/:teamId/agents',
    async ({ params, request }) => {
      const { name, role = '', avatar } = await request.json();
      const teamId = String(params.teamId);
      const store = agentStore();

      if (
        store.agents.some(
          (each) => each.name.toLowerCase() === name.toLowerCase(),
        )
      ) {
        return problem(
          409,
          `This workspace already has an agent called ${name}. Please choose another name.`,
        );
      }

      if (
        store.agents.filter((each) => each.teamId === teamId).length >= MOST
      ) {
        return problem(
          409,
          `A team can have ${MOST} agents. Please delete one first.`,
        );
      }

      const agent = teamAgent(name, {
        teamId,
        role,
        ...(avatar && { avatar }),
        createdAt: new Date().toISOString(),
      });
      store.agents = [...store.agents, agent];

      return json(partial<AgentSettingsResponseDto>(agent), 201);
    },
  ),
];
