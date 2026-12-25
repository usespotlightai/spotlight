import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { refreshMembers } from '@/hooks/api/refreshMembers';
import { unsuspendMember } from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { required } from '@/lib/required';

export function useUnsuspendMember(
  slug: string | undefined,
): UseMutationResult<void, Error, string> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (userId: string) => {
      const { error } = await unsuspendMember({
        path: { slug: required(slug), userId },
      });

      if (error !== undefined) {
        throw new Error(
          messageOf(
            error,
            t('common.useUnsuspendMember.sorryTheMemberCouldntBe'),
          ),
        );
      }
    },
    onSettled: () => refreshMembers(queryClient, slug),
  });
}
