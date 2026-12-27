import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import {
  readSlackConnection,
  type SlackConnectionResponseDto,
} from '@/lib/api';
import { required } from '@/lib/required';

const POLL_MS = 10_000;

export const slackKeys = {
  connection: (slug?: string) => ['slack', slug ?? null] as const,
};

// Spotlight makes and deletes the apps of the agents by itself.
const changes = (slack: SlackConnectionResponseDto | undefined): boolean =>
  slack?.status === 'disconnecting' ||
  (slack?.agents.some((each) => each.status !== 'ready') ?? false);

/** Whether the workspace and its agents are in Slack. */
export function useSlackConnection(
  slug: string | undefined,
): UseQueryResult<SlackConnectionResponseDto> {
  return useQuery({
    queryKey: slackKeys.connection(slug),
    enabled: Boolean(slug),
    // Connecting leaves the app and comes back, when the saved answer is old.
    refetchOnMount: 'always',
    refetchInterval: (query) => (changes(query.state.data) ? POLL_MS : false),
    queryFn: async () => {
      const { data } = await readSlackConnection({
        path: { slug: required(slug) },
        throwOnError: true,
      });
      return data;
    },
  });
}
