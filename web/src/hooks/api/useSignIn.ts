import { useMutation, type UseMutationResult } from '@tanstack/react-query';

import { authClient } from '@/lib/authClient';
import { desktopApp } from '@/lib/desktop';
import { t } from '@/lib/i18n';

type SignedInWhere = 'browser' | 'here';

export function useSignIn(
  callbackURL = '/',
): UseMutationResult<SignedInWhere, Error, void> {
  return useMutation({
    mutationKey: ['auth', 'sign-in', callbackURL],
    mutationFn: async (): Promise<SignedInWhere> => {
      const desktop = desktopApp();

      if (desktop?.signIn !== undefined) {
        desktop.signIn(callbackURL);
        return 'browser';
      }

      const { error } = await authClient.signIn.social({
        provider: 'github',
        callbackURL,
      });

      if (error) {
        throw new Error(
          error.message ?? t('common.useSignIn.sorrySignInFailedPlease'),
        );
      }

      return 'here';
    },
  });
}
