import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { refreshMembers } from '@/hooks/api/refreshMembers';
import { changeMemberRole } from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { required } from '@/lib/required';
import type { Role } from '@/lib/role';

export function useChangeMemberRole(
  slug: string | undefined,
): UseMutationResult<void, Error, { userId: string; role: Role }> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (change: { userId: string; role: Role }) => {
      const { error } = await changeMemberRole({
        path: { slug: required(slug), userId: change.userId },
        body: { role: change.role },
      });

      if (error !== undefined) {
        throw new Error(
          messageOf(
            error,
            t('common.useChangeMemberRole.sorryTheRoleCouldntBe'),
          ),
        );
      }
    },
    onSettled: () => refreshMembers(queryClient, slug),
  });
}
