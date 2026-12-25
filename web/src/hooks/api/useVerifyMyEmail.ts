import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { myEmailKeys } from '@/hooks/api/useMyEmails';
import { verifyMyEmail, type UserEmailResponseDto } from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { required } from '@/lib/required';

export function useVerifyMyEmail(
  token: string | undefined,
): UseMutationResult<UserEmailResponseDto, Error, void> {
  const queryClient = useQueryClient();

  return useMutation({
    meta: { quiet: true },
    mutationFn: async () => {
      const { data, error, response } = await verifyMyEmail({
        path: { token: required(token) },
      });

      if (data) {
        return data;
      }

      if (response?.status === 404) {
        throw new Error(t('common.useVerifyMyEmail.linkDoesNotWork'));
      }

      throw new Error(
        messageOf(error, t('common.useVerifyMyEmail.sorryTheEmailCouldntBe')),
      );
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: myEmailKeys.all }),
  });
}
