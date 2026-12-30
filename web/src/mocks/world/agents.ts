import type { TeamAgentResponseDto } from '@/lib/api';
import { daysAgo } from '@/mocks/clock';
import { GROWTH_ID, perWorld, PLATFORM_ID } from '@/mocks/world';

export const teamAgent = (
  name: string,
  over: Partial<TeamAgentResponseDto> = {},
): TeamAgentResponseDto => ({
  id: name.toLowerCase(),
  teamId: PLATFORM_ID,
  key: name.toLowerCase(),
  name,
  role: '',
  avatar: { shape: 'flower', color: 'amber' },
  managedBy: 'app',
  paused: over.standing === 'paused',
  standing: 'active',
  createdAt: daysAgo(30),
  ...over,
});

const WORKSPACE_AGENTS: readonly TeamAgentResponseDto[] = [
  teamAgent('Juno', { role: 'Keeps CI green' }),
  teamAgent('Milo', {
    role: 'Looks after dependencies',
    avatar: { shape: 'diamond', color: 'red' },
    standing: 'at-ceiling',
  }),
  teamAgent('Pip', {
    role: 'Writes the release notes',
    avatar: { shape: 'star', color: 'blue' },
    standing: 'paused',
  }),
  teamAgent('Nova', {
    teamId: GROWTH_ID,
    role: 'Watches the sign-up flow',
    avatar: { shape: 'clover', color: 'green' },
  }),
  teamAgent('Otto', {
    teamId: GROWTH_ID,
    role: 'Runs the experiments',
    avatar: { shape: 'square', color: 'teal' },
    managedBy: 'terraform',
  }),
  teamAgent('Remy', {
    teamId: GROWTH_ID,
    avatar: { shape: 'flower', color: 'purple' },
  }),
];

const SEEDED_AGENTS = WORKSPACE_AGENTS.filter(({ id }) =>
  ['juno', 'nova'].includes(id),
);

// Every chat is with an agent, so each team has one. A story can add more, or take them away.
export const agentStore = perWorld(
  (kind): { agents: TeamAgentResponseDto[] } => ({
    agents: kind === 'empty' ? [] : SEEDED_AGENTS.map((each) => ({ ...each })),
  }),
);

export const withAgents = (
  agents: readonly TeamAgentResponseDto[] = WORKSPACE_AGENTS,
): void => {
  agentStore().agents = [...agents];
};
