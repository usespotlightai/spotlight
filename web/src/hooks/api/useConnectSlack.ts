import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { slackKeys } from '@/hooks/api/useSlackConnection';
import { connectSlack } from '@/lib/api';
import { leaveTo } from '@/lib/leave-to';
import { leftForSlack } from '@/lib/slack-return';

/** Sends a workspace admin to Slack, to let Spotlight make an app for each agent. */
export function useConnectSlack(
  slug: string,
  teamId: string,
): UseMutationResult<void, Error, void> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      const { data } = await connectSlack({
        path: { slug },
        throwOnError: true,
      });

      leftForSlack({ slug, teamId });
      leaveTo(data.url);
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: slackKeys.connection(slug) }),
  });
}
