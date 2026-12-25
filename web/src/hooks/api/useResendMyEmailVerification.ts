import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { myEmailKeys } from '@/hooks/api/useMyEmails';
import {
  resendMyEmailVerification,
  type UserEmailResponseDto,
} from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';

export function useResendMyEmailVerification(): UseMutationResult<
  UserEmailResponseDto,
  Error,
  string
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (userEmailId: string) => {
      const { data, error } = await resendMyEmailVerification({
        path: { userEmailId },
      });

      if (!data) {
        throw new Error(
          messageOf(
            error,
            t(
              'common.useResendMyEmailVerification.sorryTheVerificationLinkCouldnt',
            ),
          ),
        );
      }
      return data;
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: myEmailKeys.all }),
  });
}
