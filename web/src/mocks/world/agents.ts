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

export const WORKSPACE_AGENTS: readonly TeamAgentResponseDto[] = [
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

// Teams have no agent, as before agents existed, until a story adds some.
export const agentStore = perWorld((): { agents: TeamAgentResponseDto[] } => ({
  agents: [],
}));

export const withAgents = (
  agents: readonly TeamAgentResponseDto[] = WORKSPACE_AGENTS,
): void => {
  agentStore().agents = [...agents];
};
