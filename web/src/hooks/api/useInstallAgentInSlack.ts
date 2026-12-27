import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { slackKeys } from '@/hooks/api/useSlackConnection';
import {
  installAgentInSlack,
  type SlackAppInstallResponseDto,
} from '@/lib/api';
import { leaveTo } from '@/lib/leave-to';
import { leftForSlack } from '@/lib/slack-return';

/** Installs the Slack app of an agent, at Slack where Slack asks for a person. */
export function useInstallAgentInSlack(
  slug: string,
  teamId: string,
): UseMutationResult<SlackAppInstallResponseDto, Error, string> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (agentId: string) => {
      const { data } = await installAgentInSlack({
        path: { slug, agentId },
        throwOnError: true,
      });
      return data;
    },
    onSuccess: async ({ url }) => {
      if (url !== null) {
        leftForSlack({ slug, teamId });
        leaveTo(url);
        return;
      }

      await queryClient.invalidateQueries({
        queryKey: slackKeys.connection(slug),
      });
    },
  });
}
