import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { myEmailKeys } from '@/hooks/api/useMyEmails';
import { removeMyEmail } from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';

export function useRemoveMyEmail(): UseMutationResult<void, Error, string> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (userEmailId: string) => {
      const { error } = await removeMyEmail({ path: { userEmailId } });

      if (error !== undefined) {
        throw new Error(
          messageOf(error, t('common.useRemoveMyEmail.sorryTheEmailCouldntBe')),
        );
      }
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: myEmailKeys.all }),
  });
}
