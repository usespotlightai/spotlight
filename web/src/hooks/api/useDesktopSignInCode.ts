import { useMutation, type UseMutationResult } from '@tanstack/react-query';

import { authClient } from '@/lib/authClient';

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
        throw new Error(
          'Sorry, the Spotlight app could not be logged in. Please log in from the app again.',
        );
      }

      return data.code;
    },
  });
}
