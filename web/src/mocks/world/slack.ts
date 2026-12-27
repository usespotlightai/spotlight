import type { SlackConnectionResponseDto } from '@/lib/api';
import { perWorld } from '@/mocks/world';
import { withAgents } from '@/mocks/world/agents';

// This Spotlight has no Slack app to make others with, until a story gives it one.
export const slackStore = perWorld(
  (): { connection: SlackConnectionResponseDto } => ({
    connection: {
      available: false,
      status: 'not-connected',
      account: null,
      agents: [],
    },
  }),
);

export const withSlack = (
  over: Partial<SlackConnectionResponseDto> = {},
): void => {
  withAgents();
  slackStore().connection = {
    ...slackStore().connection,
    available: true,
    ...over,
  };
};

export const IN_SLACK: Partial<SlackConnectionResponseDto> = {
  status: 'connected',
  account: 'Acme',
  agents: [
    { agentId: 'juno', status: 'ready' },
    { agentId: 'milo', status: 'waiting' },
    { agentId: 'pip', status: 'creating' },
  ],
};
