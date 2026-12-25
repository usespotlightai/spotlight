import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { inviteKeys } from '@/hooks/api/useWorkspaceInvites';
import { acceptInvite, type JoinedWorkspaceResponseDto } from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { required } from '@/lib/required';

export function useAcceptInvite(
  token: string | undefined,
): UseMutationResult<JoinedWorkspaceResponseDto, Error, void> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      const { data, error } = await acceptInvite({
        path: { token: required(token) },
      });

      if (!data) {
        throw new Error(
          messageOf(
            error,
            t('common.useAcceptInvite.sorryTheInvitationCouldntBe'),
          ),
        );
      }
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries(),
    onError: () =>
      queryClient.invalidateQueries({ queryKey: inviteKeys.byToken(token) }),
  });
}
