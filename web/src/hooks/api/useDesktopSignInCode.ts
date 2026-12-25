import { useMutation, type UseMutationResult } from '@tanstack/react-query';

import { authClient } from '@/lib/authClient';
import { t } from '@/lib/i18n';

export function useDesktopSignInCode(
  challenge: string,
): UseMutationResult<string, Error, void> {
  return useMutation({
    mutationKey: ['auth', 'desktop', 'code', challenge],
    meta: { quiet: true },
    mutationFn: async () => {
      const { data, error } = await authClient.$fetch<{ code: string }>(
        '/desktop/code',
        { method: 'POST', body: { challenge } },
      );

      if (error !== null) {
        throw new Error(t('common.useDesktopSignInCode.couldNotLogIn'));
      }

      return data.code;
    },
  });
}
