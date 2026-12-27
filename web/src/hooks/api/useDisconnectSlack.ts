import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { slackKeys } from '@/hooks/api/useSlackConnection';
import { disconnectSlack } from '@/lib/api';

export function useDisconnectSlack(
  slug: string,
): UseMutationResult<void, Error, void> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      await disconnectSlack({ path: { slug }, throwOnError: true });
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: slackKeys.connection(slug) }),
  });
}
