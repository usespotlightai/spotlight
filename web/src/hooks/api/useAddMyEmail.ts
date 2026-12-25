import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { myEmailKeys } from '@/hooks/api/useMyEmails';
import { addMyEmail, type UserEmailResponseDto } from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';

export function useAddMyEmail(): UseMutationResult<
  UserEmailResponseDto,
  Error,
  string
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (email: string) => {
      const { data, error } = await addMyEmail({ body: { email } });

      if (!data) {
        throw new Error(
          messageOf(error, t('common.useAddMyEmail.sorryTheEmailCouldntBe')),
        );
      }
      return data;
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: myEmailKeys.all }),
  });
}
